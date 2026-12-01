---
name: finish
description: Finish a branch whose work is done - the final checks (for a change the reviews and the change-verifier alongside the slow checks), the OpenSpec archive of a change, the merge into the main branch and the cleanup of its worktree and branch. Use when the user wants to verify, archive, wrap up, ship, merge or clean up a change, fix or docs branch.
argument-hint: "[branch]"
allowed-tools: Bash(openspec:*)
---

Finish the branch given as the argument, else the current branch (never the main branch,
`MAIN_BRANCH` in `.claude/flow.conf`). It starts only when the user typed `/finish` or picked the "Run /finish" button: never invoke it
yourself (not through the Skill tool either), and if you were not started that way, stop and ask. Once
started it runs to the end without asking. Stop only for what the steps name.

1. **What it is.** `git status --porcelain` must show nothing outside `openspec/`: commit the rest on
   this branch first and report the commit. Then:
   - a **change**: `openspec/changes/<name>/` exists (its name is the branch name) or the branch already
     archived it. Every task is done (`completedTasks` equals `totalTasks` in `openspec list --json`), and
     `brief.md` is the brief the user approved (its `shasum -a 256` equals the `sha256:` line of
     `.decisions-approved`); if not, say what is missing (`/apply`, the approval) and stop;
   - in **kabanchik** mode (`.claude/.kabanchik` exists): the end checks of the `kabanchik` skill
     replace step 2, and the merge in step 4 is still the user's;
   - a **fix** or **docs** branch: everything else.
   A branch that is already merged (`git branch --merged <MAIN_BRANCH>` lists it): go to step 5.

2. **Final checks**, in this order. Branches finish side by side and the first one to merge wins; a
   branch never waits for another one, only for the machine (the lock below).
   - **Up to date.** `git merge <MAIN_BRANCH>` (skip it when `git merge-base --is-ancestor
     <MAIN_BRANCH> HEAD` holds). Resolve conflicts on the branch and commit; a conflict about
     behaviour or in `openspec/specs/` is the user's call. If the merge changed a main spec this change
     modifies, copy the new requirement text into the delta's MODIFIED block before going on. A
     docs branch is done here.
   - **A fix:** `npm run check`, the `test-case-reviewer` (Sonnet, its default) on the test files it
     changed, with a findings file (below), and `npm run test:e2e -- --filter=<workspace>` for the workspaces it touched.
   - **A change, slow checks**, started first: `npm run check:full` (adds integration tests),
     `npm run test:e2e` and `npm run audit` (no known vulnerability in the packages, none critical or
     high in the images), in the background, in the same message as the reviews below, and waited for
     after them.
   - **A change, reviews**, in one message (both only read): the `test-case-reviewer` subagent on Opus
     (`model: "opus"` on the Agent call), one call per test area the branch touched
     (`git diff --name-only <MAIN_BRANCH>...HEAD`), each given only its area, and the
     `change-verifier` subagent on the change, all in the background. Each gets a findings file of
     its own (see "Findings as they come" below), so you fix gaps while they still run. Act on every
     gap and commit the fixes (their own commits). A hook records the verifier's verdict and the
     commit it started on; no agent writes `.verdict`. Show the user the verifier's "Against the
     brief" list.
     Skip the reviews when the first line of `openspec/changes/<name>/.verdict` is `PASS` and its
     `commit:` line is `git rev-parse HEAD`.
   - **A change, the last round**, once the reviews and the slow checks are back and every gap and
     failure is fixed and committed. Skip it when nothing was committed since they started. Otherwise
     call the verifier again (a re-run checks only the listed gaps and the diff since its last commit,
     so it is short) and, in the same message, start the three slow checks again; that is their only
     rerun. Repeat the round only for what it still finds.

   **The checks look after themselves** (`scripts/one-at-a-time.sh`), so start them without thinking
   about what already ran:
   - they run one at a time across all worktrees: when another session holds the lock the script
     waits and says so; never remove the lock;
   - a check that already passed on the same committed files is skipped at once, and Turborepo
     replays the workspaces a fix did not touch; never rerun a check "to be sure";
   - a run is refused, or stopped half-way, when the main branch has commits the branch lacks: another
     branch landed first. That is not a failure of the code. Go back to "Up to date": merge the main
     branch in, start the stopped checks again and call the verifier again (it keeps what it already
     found in its findings file and `.verdict`, so the re-run is short). The archive and the merge
     below refuse for the same reason and are answered the same way.

   **Findings as they come.** Before starting a reviewer, give it a findings file in its prompt:
   `<git dir>/findings/<agent>-<area>.md` (`git rev-parse --absolute-git-dir`, e.g.
   `change-verifier-<name>.md`, `test-case-reviewer-server-e2e.md`), emptied first. It appends each gap
   there as one `- ` line the moment it finds it. Watch each file with the Monitor tool
   (`tail -n +1 -F <file>`) and fix a gap as soon as it arrives, while the reviewers go on; a gap you
   cannot act on yet waits for the report. The report at the end still lists every gap.

3. **Archive** (a change). `openspec archive "<name>" -y`. A hook denies it when the brief changed after
   the approval, when the main branch has commits the branch lacks, without a PASS on the current
   commit, or with uncommitted changes outside `openspec/`. The CLI merges the delta specs into
   `openspec/specs/` and moves the change to `openspec/changes/archive/<date>-<name>/`, with its
   brief, decision log and verdict. If it reports an error, show it and stop. Then
   `openspec validate --specs` and fix what it reports in the main specs (a new main spec with `TBD`
   as its Purpose gets a real one). Commit the archive (the main specs and the moved change) and
   report the commit. Commit nothing else after it: the merge below goes through unasked only while
   everything after the verified commit is in `openspec/`.

4. **Merge.**
   - Find the main checkout: the first `worktree` entry of `git worktree list --porcelain`. Its
     `git status --porcelain` must be clean; if not, stop and tell the user.
   - The main checkout must be on the main branch. A change's worktree leaves it there. A `fix/` or
     `docs/` branch may live in the main checkout itself: when it is on the branch being finished, run
     `git -C <main checkout> switch <MAIN_BRANCH>` first. On any other branch, stop and tell the user.
   - `git -C <main checkout> merge --no-ff <branch>`. The `guard_git` hook lets it through unasked for a
     change whose archived verdict is PASS with nothing but `openspec/` after the verified commit, and
     for a `docs/` branch that touches no code, and once for a branch the user typed `/finish` for (the
     `approve` hook records it with the branch's commit; a commit after it that changes more than
     specs and docs, or a second merge, needs a new `/finish`); for everything else it asks the user, and if they
     decline, stop. The branch already holds the main branch,
     so a conflict means the main branch moved in the meantime: abort
     (`git -C <main checkout> merge --abort`) and go back to step 2.
   - Read the merge commit with `git -C <main checkout> log -1 --oneline`, chained to the merge with
     `&&`. Never a custom `--format` with a backslash-escaped space (`%h\ %s`): Claude Code puts such a
     command to the user as a permission prompt of its own.
   - Never merge any other way (`git pull`, `git push origin <branch>:<main>`, `gh pr merge`, a
     script), and do not push the main branch (the hook asks for that; the user pushes it).
   - When the user asked for a push or a PR instead of a merge: `git push -u origin <branch>`, and for a
     PR `gh pr create --base <MAIN_BRANCH> --head <branch>` filling `.github/pull_request_template.md`;
     then stop.

5. **Clean up.** A branch that lived in the main checkout itself: `git switch <MAIN_BRANCH>` (unless
   the merge already did) and `git branch -d <branch>`. A worktree and its branch are left to the tool
   that made them (Claude Code, Paradev); say nothing about removing them.

Report in a few lines: the merge commit on the main branch, and that the main branch is not pushed.
