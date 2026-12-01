---
paths:
  - "package.json"
  - "**/package.json"
  - "turbo.json"
  - "tooling/**"
  - ".github/workflows/**"
---

# Scripts, tasks and the Turborepo cache

Root `package.json` (with a `packageManager` field, which Turborepo requires):
```json
"check":      "TURBO_CACHE_DIR=\"$(git rev-parse --path-format=absolute --git-common-dir)/turbo-cache\" scripts/one-at-a-time.sh --any-base turbo run typecheck lint test:unit",
"check:full": "TURBO_CACHE_DIR=\"$(git rev-parse --path-format=absolute --git-common-dir)/turbo-cache\" scripts/one-at-a-time.sh sh -c 'turbo run typecheck lint test:unit && turbo run test:integration --concurrency=1'",
"test:e2e":   "TURBO_CACHE_DIR=\"$(git rev-parse --path-format=absolute --git-common-dir)/turbo-cache\" scripts/one-at-a-time.sh turbo run test:e2e test:e2e:ui --concurrency=1"
```

Each workspace defines the tasks it has: `typecheck` (`tsc --noEmit` of TypeScript 7, the `typescript-7`
alias at the root, five times faster; `typescript` stays on 6 for typescript-eslint, which supports
no later version yet), `lint` (`eslint . --cache
--max-warnings 0`), `test:unit`, `test:integration` (Vitest projects `<app>:unit`,
`<app>:integration`), `test:e2e` (a backend app's Vitest e2e), `test:e2e:ui` (Playwright in `apps/web`),
`build`, `dev`.

- Turborepo (`turbo.json`) caches a task by a hash of its inputs: the workspace's files, the
  workspaces it depends on, the root configs (`globalDependencies`) and the locked packages. An
  unchanged workspace gets its result replayed instead of running again.
- The cache lives in the repository's shared git directory, so every worktree of the project
  reuses it. A new root config that changes results must be added to `globalDependencies`.
- `test:e2e` and `test:e2e:ui` are cached because they depend only on the code: a backend app's e2e
  has fresh storage per file and everything outside mocked, Playwright mocks the API with `page.route`.
- `system-e2e`'s `test:integration` builds the images, so its inputs also hold the code they are built
  from (`tests/system-e2e/turbo.json`), test files left out.
- `check`, `check:full`, `test:e2e` and `audit` run through `scripts/one-at-a-time.sh`: one of them at a
  time on the machine, across every worktree; another waits, saying which worktree holds the lock.
  The script skips a check that already passed on the same committed files in the last 12 hours. All
  but `check` need a branch that holds the main branch: the run is refused, or stopped when the main
  branch moves under it, until `git merge <MAIN_BRANCH>`; Turborepo keeps the workspaces that finished.
- `check:full` runs the integration tests after the fast checks, one workspace at a time, so the image
  builds, the test PostgreSQL and the unit tests do not compete for the machine.
- Each workspace's `vitest.config.ts` takes its `test` options from `workspaceTest` in `tooling/vitest.js`,
  which caps Vitest at half the cores (`MAX_WORKERS`): Turborepo runs several workspaces at once.
- The integration and e2e tests of a workspace share one PostgreSQL per run (`sharedTestPostgres` in
  its Vitest global setup); each test file takes its own database on it with `aTestDatabase`.
- E2e runs one workspace at a time (`--concurrency=1`). One workspace only:
  `npm run test:e2e -- --filter=<workspace>`.
- `npm run test:hooks` runs the tests of the flow hooks (`.claude/hooks/tests/`) in parallel; see `scripts.md`.
- A new kind of check becomes a task in `turbo.json` and joins `check` or `check:full`; the CI
  workflow runs the same root scripts.
