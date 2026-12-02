# Project

CompetitorPulse: tracks competitor product listings over time and uses an LLM to explain in plain
English what changed between two consecutive snapshots. The assignment is `docs/instructions.md`.
External interfaces: the Zod schemas in `packages/contracts`.
Spec-driven with OpenSpec and a local flow in `.claude/` (skills, agents, hooks).

Stack: TypeScript, npm workspaces + Turborepo; NestJS, PostgreSQL (Prisma), pino, Zod, helmet; React +
Vite, TanStack Query, i18next; Vitest, Testing Library, MSW, Playwright, Testcontainers. Docker Compose
(`compose.yaml`) runs the whole system: the services, the web app, the listing source and the mock LLM.

## Layout and rules

```
apps/server/         the backend, a monolith: domain areas are feature folders in
                     src/{domain,infra,app}/ + main.ts; prisma/ (schema, migrations);
                     test/e2e/ (per-app e2e)
apps/web/            React + Vite web app, src/features/<feature>/
apps/listing-source/ provided: the external data source (Node, no deps). Never edited, never imported:
                     the backend reaches it only over HTTP at a configurable base URL
apps/mock-llm/       provided: the mock LLM (OpenAI Chat Completions shape). Never edited
packages/kernel      framework-free: ports (Clock, Random, Sleeper, ...), DomainError + ERROR_CODES
packages/contracts   Zod schemas and inferred types shared by the services and the web app
packages/service-kit shared backend pieces bound to the server framework (bootstrap, config,
                     logging, health, error mapping)
tests/support        test-only helpers for integration and e2e tests
tests/system-e2e     integration tests of the Docker Compose config and the images (no live stack)
tooling/             shared tsconfig, ESLint (layer and class rules) and Vitest presets
```
There is one backend, `apps/server`. Parts of this layout do not exist yet: the first changes create
them.

OOP with DDD and onion layers for the backends, functional React for the web app. The detailed
rules live in `.claude/rules/` and load by themselves when you read a file they cover. Read the one
you need yourself before you write a brief's "Technical" section or `tasks.md`, and before you
create the first file of a kind:

- `backend.md`: layers, interfaces and classes, request objects, contracts, errors.
- `web.md`: the web app.
- `testing.md`: how a test is written, the test levels and what each one mocks.
- `tooling.md`: the root scripts, the workspace tasks and the Turborepo cache.
- `scripts.md`: hooks and scripts: split them into small single-purpose pieces and reuse `flowlib`.

## Code

Concise, never cryptic: the least code that does the job and still reads at a glance.

- Do not inflate. No abstraction, option, layer or config for a need that does not exist yet; no
  comments that repeat the code; no defensive code for cases that cannot happen.
- Do not shrink it into a puzzle either: no clever one-liners, dense chains or abbreviated names.
  When shorter and clearer disagree, clearer wins.
- Reuse first. Before writing anything, look for what the project already has (a module, port,
  component, helper, test helper) and use or extend it. The same logic is never written twice.
- Do not reinvent what a solid library already solves well (retries, parsing, dates, scheduling),
  and do not add a dependency for what a few plain lines do (the `is-odd` kind).
- Tests are how the result is checked, so they are the easiest code to read.

## Language

English only: briefs, specs, tasks, code, comments, identifiers, UI strings in code, commit
messages and docs. Other languages only inside dedicated translation files (e.g. `locales/`);
text shown to users must come from those files, never be hardcoded in code.
Chat with the user always in the language the user writes in, AskUserQuestion questions and options
included; files stay English, and so does the one option label a hook reads: "Approve the brief". Deliberate exceptions (e.g. a test for Cyrillic input) carry `allow-non-english` on the line
or match `LANGUAGE_IGNORE` in `.claude/flow.conf`.


## Workflow

Each step is a project skill in `.claude/skills/`; the skill holds the rules of its step, so read
it when you get there, not before.

1. `/start` before the first edit of any work (`/explore` may come first to clarify). Nothing is
   changed on the main branch (`MAIN_BRANCH` in `.claude/flow.conf`), docs and these instructions
   included; a hook denies it. Small work (a fix that changes no behaviour a user can see, or a docs
   update) gets a `fix/` or `docs/` branch and skips OpenSpec; a change (new or changed behaviour)
   goes through the steps below. When it is unclear which fits, ask the user.
2. `/propose`: brief → the user's approval (with the choice of a sequential or parallel build) →
   specs → tasks. The approval is the go-ahead for step 3 only: `/apply` follows without asking.
3. `/apply`: test first, one task group at a time. It ends with "ready to merge?" and stops.
4. `/finish`: the final checks (the reviews and the verifier alongside the slow checks), the
   archive, the merge into the main branch and the cleanup. Only the user starts it, by typing
   `/finish` or picking the "Run /finish" button; the agent never starts it itself, and its own call
   of the skill approves nothing.

`/kabanchik` (`/kabanchik off` ends it): the user drives the checkout directly and the steps above are
skipped; the `kabanchik` skill says how. `/roadmap` (optional) keeps an ordered list of changes in
`docs/roadmap/`; `backlog.md` there is an unnumbered list of ideas for later, outside the flow, never the
"next" step unless the user picks an item.

## Git

- Off the main branch, commits and pushes of the branch need no approval: commit each step as it is
  done and report the commit (hash, files, message). Conventional Commits: `type(scope): summary`,
  e.g. `feat(<service>): ...`, `fix(web): ...`.
- A commit is one Bash call of this shape and nothing else, or the hook does not let it through
  unasked: `git add <paths> && git commit -m "<summary>" -m "<body or trailer>"`. One `-m` per
  paragraph; no pipe, redirect, `$(...)`, backtick, `$` or env prefix anywhere in the call, and no
  other command chained to it (`git status`, `git log -1` and `git push` may follow with `&&`).
  Read the hash from the commit's own output.
- When a command mixes what passes unasked with anything else, the `guard_git` hook denies it and
  names the passing part: run that part as a call of its own, then the rest separately.
- The main branch comes into a work branch without approval (`git merge <MAIN_BRANCH>`), at any time.
- Merging into the main branch only through `/finish`, and only after the user said the work is ready
  to merge: the `guard_git` hook lets a merge through unasked only for a branch the user typed
  `/finish` for (one merge within 12 hours, and only while the branch gets no commit of its own beyond
  specs and docs after it); anything else, a merge the agent started included, needs the user's
  approval of the git prompt. The main branch is never pushed unasked.
- Never merge, pull, rebase, reset, amend, revert, force-push or delete unmerged work without the
  user's explicit approval; a hook makes Claude Code ask. Never route around the prompt
  (`gh pr merge`, `git push origin <branch>:main`, other tools, `--no-verify`, scripts).
- The base distribution of an image (alpine, debian...) in a Dockerfile or a Compose file is the
  user's call; the `guard_images` hook asks. A version bump inside one distribution is not.

## Testing

- Tests come first: write the test, see it fail for the expected reason, write the least code that
  makes it pass, refactor with the tests green. A fix starts with a test that reproduces the bug.
- Fix the code, not the test. Change a test only when it contradicts the spec, and then say so.
- While writing, run only the test you wrote and `npx vitest related --run --exclude
  '**/*.int.test.ts' --exclude '**/*.e2e.test.ts' <the files you changed>`, never the whole suite.
- Integration and e2e tests (`npm run check:full`, `npm run test:e2e`) run only in the main agent,
  through those scripts: they take a lock shared by every worktree, and several stacks at once
  overload the machine. A run that is refused or stopped because the main branch moved is not a
  failure of the code: `git merge <MAIN_BRANCH>`, then run it again. Subagents never run them; they list the files and the main agent runs them.

## Asking

Ask through the AskUserQuestion tool, never as a plain-text list in chat: up to 4 related questions
per call, blocking ones first, each with 2-4 prepared options (recommended first). When a step ends
and the next one is a command (`/apply <change>`, `/finish`, a commit...), offer the likely
next steps as options and run the one the user picks yourself (skills through the Skill tool).

Every question carries its full context, because the user may not have followed the work: what is
being done and why, what was found, what the choice changes. Programming terms (repository,
partition key, migration, endpoint, port, test level...) and the project's entities (`Snapshot`,
`Competitor`...) stay in English, never translated; concrete classes, files and approaches are named
exactly as they are in the code. Everything else is in the language of the chat. In a Ukrainian
chat, for example:
"`SnapshotRepository` читається по partition key" <!-- allow-non-english -->
rather than "репозиторій знімків читається по ключу розділу". <!-- allow-non-english -->
