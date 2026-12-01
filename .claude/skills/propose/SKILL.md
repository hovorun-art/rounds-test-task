---
name: propose
description: Plan a change - write the one-page brief (a product cut and a technical cut) from the conversation, settle every open point with the user, and after the user approves the brief write the specs and the task list. Use when the user describes something to build, names a roadmap item, or says "propose".
argument-hint: <change-name>[: <summary of what was discussed>]
allowed-tools: Bash(openspec:*)
---

Plan change `$ARGUMENTS`: brief → the user's approval → specs → tasks, then the build (`apply`).
No project code is edited before the approval.

1. **Where.** Planning happens in the change's own worktree, on its branch. If
   `git branch --show-current` is the main branch (`MAIN_BRANCH` in `.claude/flow.conf`), write
   nothing and run the `start` skill instead: a hook denies every write there.

2. **Understand.** The name is kebab-case; the text after the colon is what was already discussed.
   If it is not clear what to build, ask. Before writing, look at what exists, read-only and in
   proportion to the change:
   - `openspec list --specs`, then `openspec show "<spec-id>" --type spec` for each related spec;
   - the code, tests and config the change will touch, and the `.claude/rules/` files that cover them.
   - `docs/product-conventions.md`, and `apps/server/prisma/schema.prisma` when the change stores
     anything.
   - this project has no design canvas: a screen is plain and unstyled, laid out as the brief says.
   What is new goes into the brief's "Database" and "Technical" sections; a conflict with an
   existing spec is a question for the user, not your call.

3. **Create the change.** `openspec new change "<name>"`. If it already exists, ask whether to
   continue it.

4. **Write the artifacts in order.** Repeat until every artifact is `done`:
   - `openspec status --change "<name>" --json` gives each artifact's status; take the next `ready` one.
   - `openspec instructions <artifact-id> --change "<name>" --json` gives its `instruction`,
     `template` and `resolvedOutputPath`. Follow the instruction: it is the rule for that artifact.
     `context` and `rules` there are constraints for you, never text for the file. Re-read the
     artifacts it depends on from disk, not from memory.
   - **brief**: write `brief.md`, and `decisions.md` next to it with one line per decision made so
     far and its reason. When it has a Database or Data flow block, call the `brief-reviewer`
     subagent in the foreground with the change name only, and act on its report before the user
     sees the brief.
   - **approval**: never write it. Settle every item under "To confirm" and offer approval the
     way the brief instruction says (the order of the questions, the exact "Approve the brief"
     label). A hook records the approval. If the user does not approve, stop and say what is
     still open.
   - **specs**, then **tasks**: only after the hook reported the approval. If something the brief
     does not settle comes up, stop, add it to "To confirm", ask, and get the brief approved again.

5. **Check.** `openspec validate "<name>" --strict`; fix what it reports.

6. **Commit** the planning on the change branch: `brief.md`, `decisions.md`, `.decisions-approved`,
   `specs/`, `tasks.md`. The marker must be in the commit: the hooks read it in every worktree of
   the change.

7. **Build.** The approval was the go-ahead for the build. The user reads only the brief, so do not
   retell the specs or the tasks: one line with the number of scenarios and task groups and the
   commit, then run the `apply` skill for the change right away, without asking.

## The brief and the decisions

- `brief.md` is the one page the user reads and approves, about 25 lines. It holds only what is
  expensive to change later: the goal, what the user can do, the database schema (the Prisma
  models in full and what the migration does to existing rows) and what is new to the project.
  Those hold only what the user said or confirmed; anything else is an item under "To confirm".
- A change is CRUD or flow. CRUD: each action creates, reads, updates or archives one record;
  the brief's weight is the data model. Flow: an action writes several tables, moves a status
  or moves a quantity between owners; the brief's "Data flow" block shows each action's writes
  in order, the states, and everything that is lost. Data is never lost silently.
- The `brief-reviewer` subagent (given the change name only) checks a brief with a Database or
  Data flow block before the user sees it, and again after either block changes.
- Cheap details (sorting, error texts, limits, edge cases, indexes) are not in the brief and not
  asked: they come from `docs/product-conventions.md` or the nearest existing feature, and a
  choice the conventions do not cover is logged in `decisions.md`.
- `decisions.md` is the change's log: every decision with its reason is appended to it, also
  later changes of the brief and deviations found while implementing. After each AskUserQuestion
  call write the answers into `brief.md` and append each decision with its reason there.
- A new library is the user's choice. Collect the candidates with their usage and fit (weekly
  downloads, latest version and its date, types, module format, the features the task needs), let
  the user choose, name it under "New" in the brief, and log the numbers and the reason.
- Specs and tasks are for the agents; they never restate the brief or each other.
- Approval comes only from the user; a hook records it. Until then, and again after any edit of
  the brief, hooks block specs and tasks.
