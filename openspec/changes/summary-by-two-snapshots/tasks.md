# Tasks

## 1. Schema, contracts and repositories

Owns: apps/server/prisma/**, packages/contracts/src/{snapshot,snapshot.test,competitor.test}.ts, apps/server/src/domain/summary/change-summary-repository.ts, apps/server/src/infra/summary/prisma-change-summary-repository{,.int.test}.ts, apps/server/src/domain/snapshot/listing-state-repository.ts, apps/server/src/infra/snapshot/prisma-listing-state-repository{,.int.test}.ts, apps/server/src/infra/database/change-summaries-migration.int.test.ts, tools/capacity/src/{seeder,seeder.int.test,measurements,measurements.test}.ts, docs/deploy.md · Depends on: none · Done when: npm run check

- [x] 1.1 schema.prisma: enum ChangeKind, ChangeSummary beforeStateId/afterStateId (Restrict relations), kinds ChangeKind[] @default([]), required source; ListingState usedAt and back relations; migration by `prisma migrate dev`; change-summaries-migration.int.test.ts follows the new columns
- [x] 1.2 packages/contracts/src/snapshot.ts: ChangeKindSchema without RENAMED, TAGLINE_REVERTED, DESCRIPTION_REVERTED; snapshot.test.ts and competitor.test.ts follow
- [x] 1.3 Test: a row is created with its pair, kinds and source, and found by its pair, status and source (prisma-change-summary-repository.int.test.ts)
- [x] 1.4 ChangeSummaryRepository and PrismaChangeSummaryRepository: record and create carry beforeStateId, afterStateId, kinds; where filters by the pair
- [x] 1.5 Test: marking a state used by id or by (competitorId, hash) sets usedAt and answers the changed row, null for a deleted state (prisma-listing-state-repository.int.test.ts)
- [x] 1.6 ListingStateRepository and PrismaListingStateRepository: update by id or by (competitorId, hash) with usedAt
- [x] 1.7 tools/capacity seeder writes the pair, kinds and source of each summary and usedAt of each state; seeder.int.test.ts and measurements.ts follow
- [x] 1.8 docs/deploy.md: reset the database volume before deploying this change, locally and on the host

## 2. Retention cleanup by usedAt

Owns: apps/server/src/infra/snapshot/postgres-snapshot-partitions{,.int.test}.ts · Depends on: 1 · Done when: npm run check

- [ ] 2.1 Test "Unused listing states are deleted" and "A used listing state is kept" (postgres-snapshot-partitions.int.test.ts)
- [ ] 2.2 Test "A listing state found again is kept" and "A listing a summary compares with is kept" (postgres-snapshot-partitions.int.test.ts)
- [ ] 2.3 The other scenarios of "Keep polls for the retention" keep their existing tests green (postgres-snapshot-partitions.int.test.ts, listing-polling.e2e.test.ts)
- [ ] 2.4 PostgresSnapshotPartitions: delete states with used_at before the retention on the deleted row itself, and none a kept poll or summary (before or after) uses

## 3. Classification and the poll

Owns: apps/server/src/domain/summary/change-classifier.ts, apps/server/src/infra/summary/change-classifier.impl{,.test}.ts, apps/server/src/infra/polling/competitor-poll.impl{,.test}.ts, apps/server/src/app/polling/polling.module.ts · Depends on: 1 · Done when: npm run check

- [ ] 3.1 Test "Price change by code", "Delisting by code", "Return by code", "Return with a new price by code", "First listing by code", "Removed text by code", "Several code changes in one poll" (change-classifier.impl.test.ts)
- [ ] 3.2 Test "Rename goes to the LLM", "New tagline goes to the LLM", "One call covers the whole change" (change-classifier.impl.test.ts)
- [ ] 3.3 ChangeClassifier takes the listing, the before listing and whether the poll before was a delisting; no earlier states; title and changed non-empty text go to the LLM
- [ ] 3.4 Test "Return with a new tagline", "A/B flip goes to the LLM once per pair", "Code-covered change is not given up" (competitor-poll.impl.test.ts)
- [ ] 3.5 Test "Reuse lookup fails in the poll"; the poll marks its listing and its before listing used (competitor-poll.impl.test.ts)
- [ ] 3.6 CompetitorPollImpl: before listing from the poll before or the last listed poll, marks by update then create, classification, reuse lookup of a DONE LLM row of the pair, summary row with pair, kinds and source; no ChangeHistory, no finishOnLiveState
- [ ] 3.7 polling.module.ts: the poll's deps without the history

## 4. Summarizer, reads and the history removed

Owns: apps/server/src/infra/summary/summarizer-loop.impl{,.test}.ts, apps/server/src/app/summary/**, apps/server/src/infra/snapshot/snapshot-service.impl{,.test}.ts, apps/server/src/app/snapshot/snapshot.module.ts, apps/server/src/domain/summary/change-history.ts, apps/server/src/infra/summary/change-history.impl{,.test}.ts, apps/server/src/domain/snapshot/snapshot-repository.ts, apps/server/src/infra/snapshot/prisma-snapshot-repository{,.int.test}.ts, apps/server/test/e2e/** · Depends on: 3 · Done when: npm run check

- [ ] 4.1 Test "Usable answer is the summary" with the prompt built from the row's before and after states, and "Old change gives up at the cap" (summarizer-loop.impl.test.ts)
- [ ] 4.2 SummarizerLoopImpl: loads the listings by the rows' state ids, age from snapshotCreatedAt; no classification, no history
- [ ] 4.3 Test "A code summary" and "A reused summary" (snapshot-service.impl.test.ts)
- [ ] 4.4 SnapshotServiceImpl: list and lastChanges read kinds and text from the summary row; readContexts and changeKinds removed
- [ ] 4.5 Delete ChangeHistory (domain, impl, test) and the anchors filter of newestPerCompetitor (snapshot-repository.ts, prisma-snapshot-repository.ts and its int test); summary.module.ts and snapshot.module.ts wiring
- [ ] 4.6 Test "A repeated pair reuses the text", "Reuse at the cap", "A waiting pair is not reused", "No reuse across competitors", "An unusable answer is not reused" (llm-change-summary.e2e.test.ts)
- [ ] 4.7 The other scenarios of "List the polls of a competitor" keep their existing tests green (snapshot-service.impl.test.ts, competitor-snapshots.e2e.test.ts)
- [ ] 4.8 Test "LLM down, polls stored" still passes, and the e2e files drop RENAMED and REVERTED cases (llm-change-summary.e2e.test.ts, competitor-snapshots.e2e.test.ts)

## 5. Web summary lines

Owns: apps/web/src/features/timeline/summary-line{,.test}.tsx, apps/web/src/features/timeline/competitor-timeline-page.test.tsx, apps/web/src/features/competitors/competitor-list-page.test.tsx, apps/web/src/locales/** · Depends on: 1 · Done when: npm run check

- [ ] 5.1 Test "A code summary line" with PRICE_CHANGED and TAGLINE_REMOVED (competitor-timeline-page.test.tsx); summary-line.test.tsx and competitor-list-page.test.tsx drop the rename cases
- [ ] 5.2 The other scenarios of "Competitor timeline view" keep their existing tests green (competitor-timeline-page.test.tsx)
- [ ] 5.3 summary-line.tsx without the RENAMED values; en.json without RENAMED, TAGLINE_REVERTED, DESCRIPTION_REVERTED
