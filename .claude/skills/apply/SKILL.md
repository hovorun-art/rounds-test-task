---
name: apply
description: Implement the tasks of a planned change, one task group at a time, test first. Use when the user wants to start or continue implementing a change, or says "apply".
argument-hint: <change-name>
allowed-tools: Bash(openspec:*)
---

Implement change `$ARGUMENTS`. With no name: use the only active change, or ask
(`openspec list --json`).

1. **Where.** In the change's own worktree, on its branch. If `git branch --show-current` is the
   main branch (`MAIN_BRANCH` in `.claude/flow.conf`), stop and run the `start` skill
   instead of switching branches here.

2. **Load.** `openspec instructions apply --change "<name>" --json` returns the state, the progress,
   the task list (each task with its file and line) and `contextFiles`. Read every context file
   (`brief.md`, the delta specs, `tasks.md`), and the `.claude/rules/` files for the code the tasks
   touch.
   - `blocked`: planning is not finished; say what is missing (`/propose <name>`) and stop.
   - `all_done`: go to step 5.
   Say in one line where the change stands: "N/M tasks, next: group K".

3. **Parallel or sequential.** The user chose it with the approval; `decisions.md` holds the answer.
   "Parallel where groups are independent": run the groups of `tasks.md` that do not depend on each
   other ("Depends on") in parallel, see the end of this skill. Otherwise, or with no answer logged,
   work sequentially. Do not ask again.

4. **One task group at a time**, following "Testing" and "Git" in CLAUDE.md:
   - for each task: the test first, see it fail for the expected reason, the least code that
     passes; then check its box (`- [ ]` → `- [x]`). Check a box only when the task is fully done.
     Stay inside the files the group lists under "Owns". Every spec scenario (WHEN/THEN) gets at
     least one test that sets up its WHEN and asserts its THEN, named after the scenario so the
     verifier can trace it;
   - when the group's tasks are done: `npm run check` (typecheck, lint, unit tests), then the
     `test-case-reviewer` subagent (Sonnet, its default) on the test files the group wrote or
     changed, with a findings file as in "Findings as they come" of the `finish` skill, and waited for
     before the commit. Give it only those paths and the findings file, never your reasoning. Add the
     missing cases as they arrive, or tell the user why a case does not belong there;
   - commit the group: one commit, `tasks.md` with its checked boxes included, and report the
     commit (hash, files, message) before the next group starts. Groups are never folded into one
     commit or split across commits.
   E2e tests run only here, in the main agent. With `TDD_STRICT=1` in `.claude/flow.conf`, a hook
   blocks edits to source files until a test file has changed on the branch.

   **Stop and ask** instead of deciding in code when:
   - something the user can do is unclear or the brief does not settle it: add it to "To confirm"
     in `brief.md`;
   - the database schema has to differ from the brief's "Database" block (a model, field, type,
     relation or what the migration does to existing rows; an index is yours to add), or the
     writes of an action from its "Data flow" block (their order, a state, what is lost);
   - the work has to differ from the brief's "Technical" section (another library, a module or
     endpoint it does not name).
   Either way the brief changes, so the user approves it again, and the decision, its reason and
   what triggered it are appended to `decisions.md`.
   A cheap detail (sorting, an error text, a limit, an edge case) is not a reason to stop: follow
   `docs/product-conventions.md` or the nearest existing feature and log it in `decisions.md`.

5. **Done.** When every task is checked and committed, stop: report the commits in a few lines and
   ask through AskUserQuestion whether the work is ready to merge, with "Run /finish" as the first
   option. Never run the `finish` skill yourself: the user starts it by typing `/finish` or picking
   that option, and only then do the final checks, the archive and the merge follow.

Merging is never part of apply: that is `finish`, and it is the user's call.

## Parallel groups (only when the user chose parallel)

- A group starts as soon as every group it depends on ("Depends on") is on the change branch: its
  worktree starts from the change branch's last commit. Start one subagent per ready group, all ready
  ones in one message, with the Agent tool, `isolation: "worktree"` and in the background; each
  follows the `work-on` skill (`<change> <group-number>`).
- Each subagent commits its group on a branch of its own (`<change>-g<N>`) and reports the hash.
  Bring the commit onto the change branch with `git cherry-pick <hash>` (one at a time), then remove
  the group's worktree and branch as one Bash call of its own, nothing else chained to it:
  `git worktree unlock <path> && git worktree remove <path> && git branch -D <change>-g<N>`. The
  `guard_git` hook lets it through unasked, `--force` and `-d` included, when `<path>` is the
  `.claude/worktrees/agent-<id>` this session's subagent got and the branch is the group's. On a
  conflict, stop and tell the user: two groups touching one file means the plan was wrong.
- Never let the pipeline wait on checks: right after a cherry-pick, first start every group that has
  just become ready, then run the finished group's test review on the test files its report lists
  while those run. What the review asks for is one follow-up commit for that group
  (`test(<scope>): ...`). Run `npm run check` once all groups are in, not after each one.
- After the last group: the group that wires the others together, if there is one, then step 5.
