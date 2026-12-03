# Tasks

## 1. The `missing` column, contract and setting

Owns: apps/server/prisma/**, packages/contracts/src/snapshot{,.test}.ts, apps/server/src/domain/snapshot/snapshot-repository.ts, apps/server/src/infra/snapshot/prisma-snapshot-repository{,.int.test}.ts, apps/server/src/app/server.config{,.test}.ts · Depends on: none · Done when: npm run check

- [x] 1.1 Test `SnapshotSchema` accepts `missing` `["TAGLINE"]` and `[]` and refuses an unknown field (packages/contracts/src/snapshot.test.ts)
- [x] 1.2 `ListingFieldSchema` (`TITLE`, `TAGLINE`, `DESCRIPTION`, `PRICE`) and `missing: z.array(ListingFieldSchema)` on `SnapshotSchema` in packages/contracts/src/snapshot.ts
- [x] 1.3 `enum ListingField` and `missing ListingField[] @default([])` on `Snapshot` in apps/server/prisma/schema.prisma; migration by `prisma migrate dev --name snapshot_missing` (read it for a drop of the objects in prisma/beyond-schema.sql)
- [x] 1.4 Test a finished poll stores `missing` and reads it back, and a new poll row has `[]` (prisma-snapshot-repository.int.test.ts)
- [x] 1.5 `missing` on `SnapshotRecord` and `SnapshotFinish` in domain/snapshot/snapshot-repository.ts; `PrismaSnapshotRepository` maps it (the raw-SQL `create` included)
- [x] 1.6 Test `PARTIAL_REMOVAL_POLLS` defaults to 2 and refuses 0 (server.config.test.ts)
- [x] 1.7 `PARTIAL_REMOVAL_POLLS: positiveInteger(2)` in apps/server/src/app/server.config.ts

## 2. Fill or drop lacking fields in the poll

Owns: apps/server/src/{domain,infra}/listing/listing-normalizer*, apps/server/src/{domain,infra}/polling/competitor-poll*, apps/server/src/app/polling/polling.module.ts, apps/server/src/infra/snapshot/snapshot-service.impl{,.test}.ts, apps/server/test/e2e/{listing-polling,competitor-snapshots}.e2e.test.ts · Depends on: 1 · Done when: npm run check

- [x] 2.1 Test the normalizer reports the lacking fields (missing, empty, `null`) and fills only the fields it is told to keep from the listing before, the hash over the filled listing (listing-normalizer.impl.test.ts)
- [x] 2.2 `ListingNormalizer.normalize` takes `before: Listing | null` and `keep: ListingField[]` and returns `missing` (domain/listing/listing-normalizer.ts, infra/listing/listing-normalizer.impl.ts)
- [x] 2.3 Tests "A lacking field is kept", "A lacking field with a real change", "A missing field is a change", "A field back after one lacking poll", "A lacking field already empty", "A lacking field on the first poll", "A lacking field across a delisting", "The run counts listed polls only" (listing-polling.e2e.test.ts for the first five, competitor-poll.impl.test.ts for the last three)
- [x] 2.4 `CompetitorPollImpl.listed`: read the poll before and the last `removalPolls - 1` listed polls in parallel, then the listing state of the last listed poll; keep a lacking field unless every one of those polls lacked it; normalize with it, then mark or add the state; the returned poll's `beforeStateId` from the same read (infra/polling/competitor-poll.impl.ts)
- [x] 2.5 Test "A poll records what its answer lacked" (competitor-poll.impl.test.ts)
- [x] 2.6 The finish writes `missing` (empty for not-listed and failed polls); `removalPolls` in `CompetitorPollImplParams`, wired from `PARTIAL_REMOVAL_POLLS` in app/polling/polling.module.ts
- [x] 2.7 Test "A listed poll carries what its answer lacked" (test/e2e/competitor-snapshots.e2e.test.ts)
- [x] 2.8 `missing` on each poll of `GET /api/competitors/:id/snapshots` in infra/snapshot/snapshot-service.impl.ts

## 3. Show lacking fields on the timeline

Owns: apps/web/src/features/timeline/**, apps/web/src/locales/en.json, apps/web/src/test-server.ts · Depends on: 1 · Done when: npm run check

- [x] 3.1 Tests "A kept field is named", "A lacking field with no value is named", "A removal after lacking polls" (competitor-timeline-page.test.tsx)
- [x] 3.2 Mark each field in the poll's `missing` on its card: kept from the previous poll when the listing has a value, missing from the answer when not (features/timeline/timeline-item.tsx, texts in locales/en.json)
- [x] 3.3 Test "Lacking fields do not break the fold" (timeline-entries.test.ts for the run, competitor-timeline-page.test.tsx for the opened row)
- [x] 3.4 The opened fold row lists each poll's lacking fields next to its time; the fold stays by listing (features/timeline/timeline-entries.ts, timeline-item.tsx)
