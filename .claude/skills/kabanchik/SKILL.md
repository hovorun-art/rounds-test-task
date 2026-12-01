---
name: kabanchik
description: Kabanchik mode - the user drives directly and the agent does what they say, fast - no OpenSpec, no questions, no reviewers or verifiers, tests at the agent's judgement and one check run at the end. Typed by the user as /kabanchik (on) or /kabanchik off.
argument-hint: "[on|off]"
---

The `approve` hook switched the mode when the user typed the command and said so; it lives in
`.claude/.kabanchik` of this checkout. Only the hook writes that file. With `off`, say that the normal
flow is back and stop.

While it is on, the flow skills are skipped; CLAUDE.md applies as written (Git, Testing, Code, English
only), with the differences below.

**The user is in control.** Do what they say, no more. No `/start`, `/propose`, `/apply`; no
brief, specs, tasks or `decisions.md`; no AskUserQuestion. Decide small things yourself and say what you
decided in one line. Ask in plain text only when you cannot go on (a missing secret, a conflict about
behaviour).

**Small context.** No subagents (no reviewer, no verifier, no Explore) unless the user asks. Read only the
files the task needs; the `.claude/rules/` file of a file you open loads by itself, follow it.

**Branch.** Work on the current branch. On the main branch, `git switch -c <short-name>` first (a hook
denies edits there).

**Tests are your call.** Write a test for the key behaviour you add or change, and one that reproduces a
bug before you fix it; not every case needs one. While working, only the related tests from "Testing";
no `npm run check`, no e2e, no `check:full` until the end.

**Commits** as in "Git", one per logical step, each with the trailer paragraph `-m "Kabanchik: yes"` (the
`guard_git` hook denies a commit without it). Put the decisions you took on your own in the commit body,
so `git log --grep "Kabanchik: yes"` shows what to look at later.

**The end** (the user says the work is done, or asks to finish / merge):
1. `git merge <MAIN_BRANCH>` unless `git merge-base --is-ancestor <MAIN_BRANCH> HEAD` holds.
2. Once: `npm run check`, and `npm run test:e2e -- --filter=<workspace>` only for the workspaces whose
   code changed and that have e2e. `npm run check:full` only when the database, a repository or
   `infra/` changed. Fix failures in the code, never skip a test, commit the fix. A run that is
   refused or stopped because the main branch moved: merge it in again and rerun.
3. `/finish`. The merge into the main branch stays the user's (they approve the prompt).

Report briefly: what changed, which tests you wrote, what ran and passed.
