# Tasks

## 1. Schema, contracts, ports and config

Owns: apps/server/prisma/**, apps/server/package.json, apps/web/package.json, package-lock.json, packages/contracts/src/{snapshot.ts,competitor.ts,index.ts}, apps/server/src/domain/{listing,snapshot,polling}/**, apps/server/src/app/server.config.ts, apps/server/src/app/server.config.test.ts · Depends on: none · Done when: npm run check

- [x] 1.1 Prisma models `ListingState`, `Snapshot`, enums `PollStatus`, `PollOutcome`, `FailureReason`, `PricePeriod` and the back relations on `Competitor` exactly as in brief.md; migration generated with `prisma migrate dev --name listing-polling`
- [x] 1.2 Contracts in `packages/contracts/src/snapshot.ts`: `SnapshotSchema` (`id`, `fetchedAt`, `outcome`, `changed`, `listing`, `failure`, `previous`), `SnapshotListSchema`, `SnapshotListQuerySchema` (`before` ISO time, `changed` boolean), `PricePointListSchema`; `LastPollSchema` and `lastPoll` in `CompetitorSchema` (`competitor.ts`); exported from `index.ts`
- [x] 1.3 Domain ports in `apps/server/src/domain/`: `ListingSource` (answer: listing, not listed, rate limited with retry-after, or a failure reason) in `listing/`, `ListingNormalizer` (raw answer → normalized fields, price and hash) in `listing/`, `ListingStateRepository` and `SnapshotRepository` and `SnapshotService` (list, prices) in `snapshot/`, `PollingLoop` in `polling/`, each with its request/response types and DI token
- [x] 1.4 Test "polling settings are read with defaults" (server.config.test.ts)
- [x] 1.5 `POLL_INTERVAL_SECONDS`, `SOURCE_REQUESTS_PER_SECOND`, `SOURCE_REQUEST_TIMEOUT_SECONDS`, `POLL_DEADLINE_SECONDS` (at least the request timeout), `POLL_STUCK_MARGIN_SECONDS` with defaults in `server.config.ts`
- [x] 1.6 Dependencies: `entities@9.0.0` in apps/server, `react-router@8.5.2` in apps/web

## 2. Normalization and storage

Owns: apps/server/src/infra/listing/listing-normalizer.impl*.ts, apps/server/src/infra/snapshot/prisma-*.ts · Depends on: 1 · Done when: npm run check

- [x] 2.1 Test "Whitespace and entities do not matter", "Price formats do not matter", "Free prices are equal", "An unreadable price is compared as text", "Other fields are ignored" (listing-normalizer.impl.test.ts: equal or different hashes and the normalized fields)
- [x] 2.2 `ListingNormalizerImpl`: trim and collapse whitespace, decode entities with `entities`, strict price parser (amount, currency, month or year; free is amount 0 only), missing/empty/null field as absent, hash over the normalized fields
- [x] 2.3 Test "a state is found by competitor and hash, and a second add of the same hash returns the first" (prisma-listing-state-repository.int.test.ts)
- [x] 2.4 `PrismaListingStateRepository`: find by `(competitorId, hash)`, add (unique-key conflict answers the existing row), find by ids
- [x] 2.5 Test "a poll is added POLLING and finished only while still POLLING", "latest poll start per competitor", "POLLING polls started before a time", "a page of finished polls newest first, before a time, changed only", "the last finished poll that is not FAILED before a poll" (prisma-snapshot-repository.int.test.ts)
- [x] 2.6 `PrismaSnapshotRepository` with those reads and the conditional finish (`updateMany` with `status: POLLING` in `where`)

## 3. Listing source client and the poller

Owns: apps/server/src/infra/listing/http-listing-source*.ts, apps/server/src/infra/polling/** · Depends on: 1 · Done when: npm run check

- [x] 3.1 Test "Failures are kept with their reason", and that `200`, `404` and `429` with `Retry-After` give a listing, not listed and rate limited (http-listing-source.int.test.ts, against a local HTTP server)
- [x] 3.2 `HttpListingSource`: `GET <LISTING_SOURCE_BASE_URL>/listings/<encoded id>` with the request timeout, answer classified into the `ListingSource` answer
- [x] 3.3 Test "A field change is a change", "Same listing is not a change", "A missing field is a change", "Delisted and back are changes", "The first poll is not a change", "Failed polls are skipped" (infra/polling/competitor-poll.impl.test.ts)
- [x] 3.4 `CompetitorPollImpl`: add the POLLING poll, ask the source, find or add the state, decide `changed` against the last finished poll that is not FAILED, finish only while still POLLING
- [x] 3.5 Test "A 429 retry is the same poll", "Still rate limited at the deadline", "A late answer does not finish a swept poll" (competitor-poll.impl.test.ts)
- [x] 3.6 429 handling in `CompetitorPollImpl`: report the wait to the loop, retry while a request can still end by the deadline, else finish as `RATE_LIMITED`
- [x] 3.7 Test "Requests are spaced by the rate", "A 429 pauses all polling", "Never polled and longest waiting go first", "A hanging source does not hold up others", "A poll left by a crash is finished" (polling-loop.impl.test.ts, fake Clock and Sleeper)
- [x] 3.8 `PollingLoopImpl`: due competitors (tracked, no start within the interval, none POLLING) oldest start first, requests started at the rate without waiting for earlier answers, a global pause on 429, the stuck-poll sweep, start and stop

## 4. API, wiring and backend e2e

Owns: apps/server/src/infra/snapshot/snapshot-service.impl*.ts, apps/server/src/infra/competitor/competitor-service.impl*.ts, apps/server/src/app/{snapshot,polling,competitor}/**, apps/server/src/app/app.module.ts, apps/server/test/** · Depends on: 1, 2, 3 · Done when: npm run check

- [x] 4.1 Test "Polls newest first", "A listed poll carries its listing", "A failed poll carries its reason", "A not-listed poll", "A poll in progress is not listed", "A changed poll carries what was before", "Older pages", "Only changed polls", "Timeline of an id not tracked", "History comes back with the id", "Invalid query is refused" (test/e2e/competitor-snapshots.e2e.test.ts)
- [x] 4.2 `SnapshotServiceImpl.list` (page of 100, `previous` for changed polls, `404` for an id not tracked) and `GET /api/competitors/:id/snapshots` in `app/snapshot/snapshot.controller.ts`
- [x] 4.3 Test "Price points at each change", "Prices of an id not tracked" (competitor-snapshots.e2e.test.ts)
- [x] 4.4 `SnapshotServiceImpl.prices` and `GET /api/competitors/:id/prices`
- [x] 4.5 Test "The last poll of each competitor"; "List sorted by id", "Removed competitors are not listed", "Empty list" stay green with `lastPoll` (competitors.e2e.test.ts)
- [x] 4.6 `lastPoll` in `CompetitorServiceImpl` list, read through `SnapshotService`
- [x] 4.7 Test "A tracked competitor is polled", "A competitor polled within the interval is not polled again", "A competitor is polled again after the interval", "A removed competitor is not polled", "A competitor with a poll in progress is not polled again", "A listing is kept", "Not listed is kept" (test/e2e/listing-polling.e2e.test.ts, `ListingSource` mocked at its token)
- [x] 4.8 `app/polling/polling.module.ts` wires the source client, the poll and the loop, starts the loop with the app and stops it on shutdown; `server-under-test.ts` swaps the `ListingSource` token and lets tests run a tick

## 5. Web: list and timeline from the design

Owns: apps/web/src/** · Depends on: 1 · Done when: npm run check

- [x] 5.1 Test "An id opens its timeline" (competitor-list-page.test.tsx)
- [x] 5.2 `react-router` routes `/` and `/competitors/:id` in the app entry; ids URI-encoded in links
- [x] 5.3 Test "Shows the last poll", "Shows the list loading and failing"; "Shows tracked competitors", "Shows the empty state", "User adds a competitor", "User sees why an add failed", "User removes a competitor" stay green (competitor-list-page.test.tsx)
- [x] 5.4 List page restyled after `design/Main.dc.html` and `design/ListStates.dc.html` (desktop, no 24-hour parts) in `src/styles.css`, texts in the locale files
- [x] 5.5 Test "Header with the current price and its chart", "Polls newest first with times", "Unchanged polls are folded", "Not-listed polls" (features/timeline/competitor-timeline-page.test.tsx)
- [x] 5.6 Timeline page after `design/Timeline.dc.html`: header, SVG price chart from `/prices`, polls from `/snapshots` (infinite query), runs folded
- [x] 5.7 Test "A change shows before and after" (competitor-timeline-page.test.tsx and features/timeline/word-diff.test.ts)
- [x] 5.8 Changed poll card with fields before and after and a word diff (`word-diff.ts`, a longest-common-subsequence over words)
- [x] 5.9 Test "A failed poll shows its reason", "Changes only", "Older polls", "Timeline states" (competitor-timeline-page.test.tsx)
- [x] 5.10 Failed and not-found rows, "All polls / Changes only", "Load older polls", the states from `design/TimelineStates.dc.html`

## 6. Contract of the current listing

Owns: packages/contracts/src/snapshot*.ts · Depends on: 1 · Done when: npm run check

- [x] 6.1 Test that `CurrentListingSchema` accepts a listed, a not-listed and a never-listed answer and rejects a `since` that is not UTC (snapshot.test.ts)
- [x] 6.2 `CurrentListingSchema`: `{ listing, listedAt, since: { title, tagline, description, price }, lastPoll: { fetchedAt, outcome, failure } | null, notListed: { since, polls } | null }`, times as ISO 8601 UTC

## 7. API of the current listing

Owns: apps/server/src/domain/snapshot/**, apps/server/src/infra/snapshot/**, apps/server/src/app/snapshot/**, apps/server/test/** · Depends on: 6 · Done when: npm run check

- [x] 7.1 Test "Each field with the time it got its value", "A value kept across a delisting", "Not listed now", "Last poll failed", "No listing yet" (snapshot-service.impl.test.ts) and "Current listing of an id not tracked" plus one listed case (test/e2e/competitor-snapshots.e2e.test.ts)
- [x] 7.2 `SnapshotService.current` from the last finished poll, the last listed poll, the changed polls and their states, and the not-listed run; new repository reads with int tests where needed
- [x] 7.3 `GET /api/competitors/:id/current` in `app/snapshot/snapshot.controller.ts`

## 8. Web: the current listing card

Owns: apps/web/src/** · Depends on: 6 · Done when: npm run check

- [x] 8.1 Test "Current listing card", "Current listing when not listed", "Current listing when the last poll failed" and the description toggle (features/timeline/competitor-timeline-page.test.tsx or a test of the card's own file)
- [x] 8.2 The card after `design/Timeline.dc.html` ("Current listing") and `design/TimelineStates.dc.html` ("Current listing when the last poll isn't OK"), above the price chart, read from `/current`, without the promo banner row; texts in the locale files
