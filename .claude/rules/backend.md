---
paths:
  - "apps/*/src/{domain,infra,app}/**"
  - "apps/*/src/main.ts"
  - "apps/*/test/**"
  - "packages/{kernel,service-kit,contracts}/**"
---

# Backend code (DDD + onion, OOP)

These rules apply to `apps/<service>`, `packages/kernel` and `packages/service-kit`. They never apply
to `apps/web` (see `.claude/rules/web.md`): do not force layers, classes, interface-plus-implementation
pairs or DI onto React.

## Layers

Every service's `src/` has exactly `domain/`, `infra/` and `app/` (plus `main.ts`). Features go inside
each layer as subfolders (`domain/health/`, `infra/health/`, `app/health/`), with deeper subfolders
when they divide the code logically (`infra/health/http/`).
- `domain/`: only what is not implemented: interfaces (ports and use cases) with their
  Request/Response types and DI token, value types, and domain errors. No classes with logic, no
  framework, database driver or logger imports.
- `infra/`: every implementation of a `domain/` interface: use-case logic and adapters (database,
  cache, queue and HTTP clients, the logger).
- `app/`: the server framework's entry points (routes or controllers, guards, error mapping,
  lifecycle hooks) and the wiring (`app/app.module.ts`, `app/<feature>/<feature>.module.ts`, or the
  framework's equivalent); entry points call `domain/` interfaces through DI tokens.

Dependencies: `domain/` imports only `packages/kernel`, contract types and other `domain/` files;
`infra/` imports `domain/`, `infra/`, kernel and contracts; `app/` imports `domain/`, kernel and
contracts, and only `*.module.ts` files import `infra/` to wire it. ESLint
(`eslint-plugin-boundaries`) enforces it.

## Classes

- Interfaces first: every class implements an interface (from `domain/`, the kernel, or a framework
  interface). No standalone classes. Bound to their interface through DI with a `Symbol` token.
- No free functions: all logic lives in class methods. A helper used by one class is a `private`
  method of it. Exempt: `main.ts` and configuration files.
- Constructors take at most two objects: `d: <Class>Deps` (collaborators: ports, clients, loggers)
  and, when the class needs configuration, `p: <Class>Params` (values and options), always with
  named properties, never positional values:
  `constructor(private readonly d: HeartbeatLoopImplDeps, private readonly p: HeartbeatLoopImplParams)`.
  A class with only data (an error) takes just `p`. The wiring builds both in factories. Exempt:
  classes the framework instantiates itself (controllers, guards, filters, hooks).
- Every public method that has inputs takes one request object and returns one response object (or
  a Promise of it), named `<Method><Interface>Request` / `<Method><Interface>Response`, e.g.
  `HeartbeatLoop.run(req: RunHeartbeatLoopRequest): Promise<RunHeartbeatLoopResponse>`. A method
  without inputs takes no parameter at all: `clock.now()` returns `NowClockResponse`. Applies to
  kernel ports too. Exempt: framework-owned signatures (`canActivate`, `catch`, controller handlers
  returning contract types).
- Implementation names: `<Tech><Interface>` when a technology or strategy distinguishes it
  (`HttpPaymentGateway`, `SqlOrderRepository`); `<Interface>Impl` only when there is nothing
  meaningful to distinguish it by yet. File names follow the class (`http-payment-gateway.ts`,
  `heartbeat-loop.impl.ts`). Test fakes: `Fake<Interface>`.
- Features use each other only through `domain/` interfaces and their DI tokens, never another
  feature's `infra/` class. Calls between features must work if the other side later becomes a
  remote service: plain data in and out (contract types), no shared entities, no shared transactions.
- Name things after the domain, not after technical roles (processor, manager, helper, utils);
  `Service` and `Repository` below are the only role names.

## Services and repositories

- Use cases: one `<Entity>Service` per entity users act on, never a plural or a feature name
  (`PositionService`, not `Positions`; `CatalogItemService`, not `SupplyCatalog`). Token
  `<ENTITY>_SERVICE`, file `<entity>-service.ts`, implementation `<Entity>ServiceImpl`.
- Data: one `<Entity>Repository` per entity, over that entity's one table, and only plain CRUD with
  these method names: `create` (returns the row, or null when a unique key already holds it),
  `find({ where, order?, limit? })` (returns rows; one row is `limit: 1`), `update({ where, data })`
  (returns the number of rows changed, or the changed row when the caller needs it from the same
  write; a state condition is a field of `where`), `delete({ where })` (a soft delete) and `count({ where })`; a repository has only
  the ones its callers use. `where` is a plain typed filter of the table's own fields. No
  domain-named finders (`findPrevious`, `countNotListed`): what "previous" or "a run" means is a
  filter the service builds. No checks, no diffs, no joins or writes
  of another table, no transactions across tables. That logic lives in a service over the
  repositories (`PositionService` combines `PositionRepository` and `PositionItemRepository`).
- Only repositories touch tables; other code, another feature's service included, reads and writes
  through them. Exception: the demo seed (`infra/demo/`), which fills every table in one
  transaction.
- Exception for a write that must be all or nothing across tables or features: a service runs the
  repositories inside the `DatabaseTransaction` port (`domain/database/`), never by passing a
  transaction client around. Its Prisma adapter routes every repository call made inside `run` to
  the open transaction, so the repositories stay plain CRUD. Rows that a concurrent write must not
  change meanwhile are held with `find({ id, lock: true })`. Today `VehicleRouteService` uses it (every
  route action, for the all-or-nothing receipt confirm), and `VehicleService` (add, edit, archive) and
  `PositionService` (archive) hold their rows in it so the archive rules hold against the route
  actions; another use is a decision for the user.

## Async calls and complexity

Check every change for how many async calls (database queries, HTTP requests) it makes and how they grow.
- No call per item in a loop (`for ... await find`, `Promise.all(ids.map(find))`): read the items in one call
  (`in`, a filter over a range, one conditional `update` for many rows). The number of calls of one request or one
  tick stays fixed, whatever the number of rows.
- Calls that do not depend on each other and are always made go in parallel (`Promise.all`), not one after another.
- Keep the time low, O(n) or O(n log n) over what was read: a `Map` or `Set` for lookups, not a nested `find`
  or `filter` inside a loop.
- Within reason: optimize what grows with the data or runs often (each request, each tick). No caches, extra
  layers or clever code for a fixed handful of calls or a list that stays small; clearer wins there.

## Rules in the server, migrations from Prisma

The business rules live in the server, not in the database.

- The database holds only what `schema.prisma` expresses: tables, keys, unique constraints, relations and indexes.
  No `CHECK` constraints, triggers, row-level security or database functions.
- Every model ends with the same three fields:
  `createdAt DateTime @default(now()) @map("created_at")`, `updatedAt DateTime @updatedAt @map("updated_at")` and
  `deletedAt DateTime? @map("deleted_at")`. A domain time is a field of its own, never one of these. One exception:
  `snapshots.created_at` is the poll's start and the partition clock (see the exceptions for the `snapshots`
  partitions below).
- Soft delete is the only delete. The shared Prisma client extension (`infra/database/soft-delete-extension.ts`)
  adds "not deleted" to the filter of every read and write unless the filter names `deletedAt` itself, and turns
  `delete` into setting `deletedAt`. Code never filters `deletedAt: null` by hand and never deletes a row.
  One exception: `PrismaSnapshotRepository.find` with `newestPerCompetitor` is raw SQL (a LATERAL join, since
  Prisma runs `distinct` in memory), so it writes `deleted_at IS NULL` itself.
- Migrations are generated by Prisma (`prisma migrate dev --name <name>`) from `schema.prisma` and never written or
  edited by hand. One exception: what Prisma cannot express (the `snapshots` partitions, a partial index) is added
  to a migration made with `--create-only`, and written in `prisma/beyond-schema.sql` as Postgres prints it back;
  `beyond-schema.int.test.ts` fails when the migrated database and that file disagree. Prisma does not know of these
  objects, so read every migration it generates for a drop or rebuild of one of them.
- A rule on the data (a format, an allowed state, a limit) is checked once in the server: input formats at the edge
  (the Zod contract), state rules in the service.
- Two writes at once are decided by the database without hand-written SQL: a unique or primary key, or a
  conditional write through the repository (`updateMany` with the expected state in `where`, the number of changed
  rows deciding the answer); never a read before the write.

### Exceptions for the `snapshots` partitions

`snapshots` is `PARTITION BY RANGE (created_at)`, one partition per UTC day (`snapshots_YYYY_MM_DD`); Prisma cannot
express that. Only for it, and for the summaries tied to it, these rules give way:
- The migration that rebuilds the table is made with `prisma migrate dev --create-only` and finished by hand (the
  partitions, the copy of every row with its id, the keys and indexes).
- A poll row is inserted by raw SQL (`PrismaSnapshotRepository.create`, one statement) only while its competitor is
  tracked, holding the competitor row `FOR SHARE` meanwhile, and answers null otherwise: a removal committing at the
  same moment is never missed, and no extra query or transaction is spent on it. One more exception to "no hand-written
  SQL" and to plain `create`.
- A partitions adapter (`SnapshotPartitions`, `infra/snapshot/`) runs the partition DDL (make a day, detach and drop
  an expired day) and hard-deletes an expired day's summaries, polls and the listing states no kept poll uses, and the
  banners last seen before the retention, by raw SQL under a Postgres advisory lock that only one server process holds.
  Nothing else deletes a row.
- `snapshots.created_at` is the poll's start and the partition clock: retention is by the age of the row, and every
  read of many polls names a `created_at` bound so it touches only the days it needs. `change_summaries` keeps a copy
  of it (`snapshot_created_at`) because a foreign key to a partitioned table holds the partition key.

## Services and shared code

- Each service owns its data: only it touches its tables; others read through its HTTP API. Apps
  never import each other's code; they talk over HTTP.
- No logic is written twice: framework-free shared code goes to `packages/kernel`, framework-bound
  shared code to `packages/service-kit`; apps add their own parts through params.
- Time, randomness and sleeping come in through injected ports (`Clock`, `Random`, `Sleeper` from
  `packages/kernel`), so the logic tests deterministically.
- Health checks report only their own process, never related services.
- Structured JSON logging through a logger port (pino, `PinoLogger` in service-kit).

## Validation and contracts

Every request, message and response body has a Zod schema in `packages/contracts`; types are inferred
from the schemas (`z.infer`), never written twice. Input is validated at the edge (HTTP handlers and
message consumers); inner layers trust their types.

## Errors

Our own error classes extending `DomainError`, each with a stable `code` from the closed list
`ERROR_CODES` in `packages/kernel` (a code outside it does not compile; contracts build the
`ErrorCode` schema from the same list), plus structured `details`. A new failure adds its code to
`ERROR_CODES` first, and its HTTP status to the filter's table (in service-kit). Code handles errors
by class or `code`, never by message text. `domain/` interfaces declare these errors and `infra/`
code throws them; one exception filter per app maps codes to HTTP status and a uniform body (`code`,
`message`, `details`). Never throw strings or bare `Error` for expected failures; unknown errors are
logged and returned as a generic 500.
