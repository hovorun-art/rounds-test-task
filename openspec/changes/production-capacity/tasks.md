# Tasks

## 1. Daily-partitioned polls and bounded reads

Owns: apps/server/prisma/**, apps/server/src/{domain,infra}/snapshot/{snapshot-repository,listing-state-repository,snapshot-service,prisma-snapshot-repository,prisma-listing-state-repository,snapshot-service.impl}*, apps/server/src/{domain,infra}/summary/{change-summary-repository,change-history,prisma-change-summary-repository,change-history.impl}*, apps/server/src/infra/polling/competitor-poll.impl*, apps/server/src/app/server.config*, .claude/rules/backend.md · Depends on: none · Done when: npm run check:full

- [x] 1.1 Prisma schema per the brief (Snapshot `@@id([id, createdAt])`, `@@index([stateId])`, ChangeSummary `snapshotCreatedAt` and composite relation) and a migration made with `--create-only` and finished by hand: daily range partitions of `snapshots` for every day with polls and the next 7, rows copied with ids, sequence continued, `snapshot_created_at` filled, in one transaction
- [x] 1.2 Test "Polls are stored on any day" (apps/server/src/infra/snapshot/prisma-snapshot-repository.int.test.ts)
- [x] 1.3 Test "Removed while due" (prisma-snapshot-repository.int.test.ts): `create` inserts the poll row only while the competitor is tracked, holding its row FOR SHARE, and returns null otherwise; CompetitorPollImpl skips a null start
- [x] 1.4 Test "Expired polls are not listed", "Since starts at the oldest kept poll", "Price history starts at the oldest kept poll", "Previous across a long gap" (snapshot-service.impl.test.ts and prisma-snapshot-repository.int.test.ts): every history read bounded by `created_at` (retention for the list and "the poll before", the timeline keeps its `fetchedAt` order and cursor with `created_at < before`)
- [x] 1.5 Bounded reads in PrismaSnapshotRepository and SnapshotServiceImpl; newest-per-competitor read takes a `createdAt` lower bound
- [x] 1.6 Test "Revert to a kept value by code", "Revert to an expired value goes to the LLM" (change-history.impl.test.ts)
- [x] 1.7 Test "A used listing state is kept" (prisma-listing-state-repository.int.test.ts): a poll finishing on a state deleted under it finds or creates the state again (CompetitorPollImpl, PrismaListingStateRepository)
- [x] 1.8 ChangeSummary rows written and read with `snapshotCreatedAt` (PrismaChangeSummaryRepository, CompetitorPollImpl)
- [x] 1.9 Config keys in server.config.ts: `POLL_INSTANCE_INDEX`, `POLL_INSTANCE_COUNT`, `POLL_MAX_IN_FLIGHT`, `POLL_REFRESH_SECONDS`, `POLL_REPORT_SECONDS`, `HISTORY_RETENTION_DAYS`, `PARTITION_DAYS_AHEAD`, `PARTITION_MAX_ATTEMPTS`, `PARTITION_BACKOFF_SECONDS`, `CLOCK_START`, `CLOCK_SPEED`, with server.config.test.ts cases
- [x] 1.10 backend.md: the exceptions of the brief (conditional poll insert; partition migration, DDL, deletes under an advisory lock; `created_at` as the partition clock)

## 2. Partition job: make days, expire days, clean states

Owns: apps/server/src/domain/snapshot/snapshot-partitions*, apps/server/src/infra/snapshot/{postgres-snapshot-partitions,partition-job}*, apps/server/src/app/snapshot/** · Depends on: 1 · Done when: npm run check:full

- [x] 2.1 SnapshotPartitions port (make days ahead, expire a day, delete unused states) and PartitionJob interface in domain/snapshot
- [x] 2.2 Test "An expired day is deleted at midnight", "Polls within the retention are kept", "Summary deleted with its poll", "A waiting summary expires with its poll" (postgres-snapshot-partitions.int.test.ts)
- [x] 2.3 PostgresSnapshotPartitions: make missing days ahead; per expired day one transaction deleting its summaries, then DETACH and DROP; all under an advisory lock with a lock timeout
- [x] 2.4 Test "Unused listing states are deleted" (postgres-snapshot-partitions.int.test.ts): states older than the retention with no kept poll, deleted in batches after the drops
- [x] 2.5 Test "Days missed while stopped are caught up", "A failed run is retried" (partition-job.impl.test.ts)
- [x] 2.6 PartitionJobImpl: runs at start and at each UTC midnight by the Clock, retries a failed run after a growing pause up to the configured attempts, logs each failure
- [x] 2.7 Test "Summary deleted while worked on" (summarizer against a deleted row, postgres-snapshot-partitions.int.test.ts)
- [x] 2.8 Wire PartitionJob in app/snapshot/snapshot.module.ts with start and stop on the module lifecycle
- [x] 2.9 Test "Polls newest first", "A listed poll carries its listing", "A failed poll carries its reason", "A not-listed poll", "A poll in progress is not listed", "A changed poll carries what was before", "Older pages", "Only changed polls", "Timeline of an id not tracked", "History comes back with the id", "Invalid query is refused", "A changed poll carries its summary state", "An LLM summary", "A code summary", "No summary and why", "An unchanged poll has no summary state", "Removed competitor waits", "Re-added competitor resumes": the existing tests of these unchanged scenarios pass on the partitioned table (apps/server/test/e2e, the summarizer tests), renamed only where a scenario name changed

## 3. Polling dispatcher

Owns: apps/server/src/{domain,infra,app}/polling/** except competitor-poll.impl*, apps/server/src/infra/rate/**, apps/server/src/{domain,infra}/competitor/competitor-service*, apps/server/src/infra/time/** · Depends on: 1 · Done when: npm run check:full

- [ ] 3.1 Test "A tracked competitor is polled", "A competitor polled within the interval is not polled again", "A competitor is polled again after the interval", "Never polled and longest waiting go first", "A removed competitor is not polled", "A competitor with a poll in progress is not polled again" (polling-loop.impl.test.ts)
- [ ] 3.2 PollingLoopImpl as a dispatcher: in-memory schedule loaded at start and refreshed every configured period, the most overdue first at each free request of the limiter, no wait for polls in flight
- [ ] 3.3 Test "A slow answer does not hold up others", "Polls in flight are capped", "Too many to fit the rate" (polling-loop.impl.test.ts)
- [ ] 3.4 Test "A poll left by a crash is finished", "A late answer does not finish a swept poll" (polling-loop.impl.test.ts): the stuck sweep runs with the refresh
- [ ] 3.5 Test "Added competitor is polled" (polling-loop.impl.test.ts and competitor-service.impl.test.ts): an add or remove on the same server updates its schedule at once through a domain port
- [ ] 3.6 Test "Each instance polls its share", "One instance polls all" (polling-loop.impl.test.ts)
- [ ] 3.7 Test "Requests are spaced by the rate", "A 429 pauses all polling", "A 429 retry is the same poll", "Still rate limited at the deadline" (polling-loop.impl.test.ts, spaced-rate-limiter.test.ts): the rate is the configured rate divided by the instance count
- [ ] 3.8 Test "Budget report" (polling-loop.impl.test.ts) and the periodic log entry
- [ ] 3.9 Clock with configured start and speed (infra/time) and a Sleeper that follows its speed, wired in app/polling/polling.module.ts and app.module providers it already owns

## 4. Capacity check workspace

Owns: tools/capacity/**, docker/capacity-source.Dockerfile, compose.yaml, package.json (root workspaces and script), tests/system-e2e/** for the new service · Depends on: 1 · Done when: npm run check

- [ ] 4.1 tools/capacity workspace: package.json, tsconfig, the root `workspaces` entry and the root script `capacity:check`
- [ ] 4.2 Listing generator (tests in generator.test.ts): deterministic per id and time, about one change a day of price, tagline, description or title, noise fields, varying price formats, failed and partial answers, delistings, all by config
- [ ] 4.3 Fake listing source over HTTP from the generator, with the configured clock start and speed, the global rate limit answering `429` with `Retry-After` (tests in fake-source.test.ts)
- [ ] 4.4 Capacity-source Dockerfile and Compose service under the `capacity` profile; system-e2e test of the Compose config
- [ ] 4.5 Seeder: refuses a database with any competitor row, writes the competitors, the listing states, 91 days of polls with ids from their sequence and the day partitions, and a done summary per changed poll, in batches
- [ ] 4.6 Runner and report: starts the server with the fake source and the clock just before a UTC midnight for the configured minutes, then prints polling evenness, budget use, the day dropped, the LLM cap reset, table sizes, and the plans and times of the schedule, list, timeline page and summarizer reads
