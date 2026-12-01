# Brief: competitor-tracking

Kind: flow

## Product

Goal: a user keeps the list of competitors the system will track, so the polling change has something to poll.

Behaviour:
- `POST /api/competitors {"id"}` starts tracking an id and answers `201` with `{ "id", "createdAt" }`; an id tracked now is refused with `409`.
- The id is not checked against the listing source: an id it does not know is tracked, and its polls will show "not found".
- An id is any non-empty string of at most 100 characters, with surrounding spaces stripped, that is not `.` or `..` and has no `/`, no control characters (`\u0000`-`\u001F`, `\u007F`) and no broken Unicode (a lone surrogate); anything else is refused with `400`, since such an id could not be stored as sent or removed through its URL.
- `GET /api/competitors` lists the tracked competitors `[{ "id", "createdAt" }]`; deleted ones are not listed.
- `DELETE /api/competitors/:id` stops tracking it and answers `204`; an id not tracked now answers `404`.
- Removing keeps the competitor's history: adding the same id again tracks it again with its earlier history.
- The web app opens on the competitor list view under the app name: a form to add an id, the tracked ids with a remove button each, an empty state.

Not doing:
- Polling, snapshots, the timeline view, the "changed in the last 24 hours" mark (`listing-polling`, `llm-change-summary`).

## Database

```prisma
model Competitor {
  id        String    @id
  createdAt DateTime  @default(now()) @map("created_at")
  updatedAt DateTime  @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")

  @@map("competitors")
}
```
`createdAt` is the first add and never changes, also when a deleted id is added again; `updatedAt` is the last write; `deletedAt` is the soft delete. All three are on every model of the project. The id string is the key snapshots (`listing-polling`) will reference, so the row stays after a remove.
The id format is checked by the server only; the database has no constraint on it.
Migration: new tables only (the project's first migration, generated again by Prisma since the branch is not merged; a local database that ran any earlier version is reset).

## Data flow

### The user starts tracking an id

```mermaid
flowchart LR
  user["User"] -- "the id" --> p(("Track the id"))
  p -- "1. insert, or update only if deleted (deletedAt cleared)" --> c[("competitors")]
```
Insert; on a key conflict, update only a deleted row; when that changes no row the id is tracked now: `409`.

### The user stops tracking an id

```mermaid
flowchart LR
  user["User"] -- "the id" --> p(("Mark the id removed"))
  p -- "1. soft delete (deletedAt) only if tracked" --> c[("competitors")]
```
One conditional write; when it changes no row the id is not tracked now: `404`.

States:
```mermaid
stateDiagram-v2
  [*] --> tracked: add
  tracked --> removed: remove
  removed --> tracked: add again
```
Read from `deletedAt`: null is tracked, set is removed.

Lost: adding a deleted id again clears its `deletedAt`, so the dates of an earlier pause are not kept; `createdAt` keeps the first add, and the pause stays visible on the timeline as the time without polls.

## Technical

New:
- The first Prisma model and migration, and the Prisma client the repositories share (`app/database/database.module.ts`).
- The first feature: `competitor` in `domain/`, `infra/`, `app/` (`CompetitorService`, `CompetitorRepository`, a controller under `/api/competitors`).
- Contracts: `CompetitorSchema`, `AddCompetitorRequestSchema`, the list response; error code `CONFLICT` (`409`).
- Web: `features/competitors/` replaces the empty home page, keeping the app name.
- Every model has `createdAt`, `updatedAt` and `deletedAt` in the same shape, and soft delete is the only delete: a Prisma client extension adds "not deleted" to the filter of every read and write unless the filter names `deletedAt` itself, and turns `delete` into setting `deletedAt` only on a row not deleted yet (a rule in `.claude/rules/backend.md`).
- Repositories stay plain: `create`, `update`, `remove`, `list`; a state condition is a simple filter of `update` ("only if deleted").
Risks:
- Two adds or two removes of one id at once: the primary key and conditional writes decide, so one wins and the other gets `409` or `404`; never a read before the write.
Capabilities: `competitor-tracking` (new)

## To confirm
