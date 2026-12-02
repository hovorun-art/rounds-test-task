# Tasks

## 1. Foundations: schema, contracts, ports, config, locale keys

Owns: apps/server/prisma/**, packages/contracts/src/{snapshot,competitor}*.ts, apps/server/src/domain/summary/**, apps/server/src/domain/listing/price-parser-fallback.ts, apps/server/src/domain/database/database-transaction.ts, apps/server/src/infra/database/prisma-database-transaction*.ts, apps/server/src/app/database/**, apps/server/src/app/server.config*.ts, apps/web/src/locales/en.json · Depends on: none · Done when: npm run check

- [x] 1.1 Test the snapshot schema accepts `summary`, `summaryStatus` and `changes`, and the competitor list item accepts `lastChange` (packages/contracts/src/snapshot.test.ts, competitor.test.ts)
- [x] 1.2 Contracts: `SummaryStatusSchema`, `ChangeKindSchema` and the new fields on `SnapshotSchema` and the competitor list item (packages/contracts/src/snapshot.ts, competitor.ts)
- [x] 1.3 schema.prisma: enums `SummarySource`, `SummaryStatus`, models `ChangeSummary` and `LlmUsage`, back relation on `Snapshot`; generate the migration, then add by hand at its end the one `INSERT ... SELECT` of a PENDING row with no source for each changed snapshot (apps/server/prisma/)
- [x] 1.4 Test a run inside the transaction is all or nothing (apps/server/src/infra/database/prisma-database-transaction.int.test.ts)
- [x] 1.5 `DatabaseTransaction` port and its Prisma adapter routing repository calls to the open transaction, wired in apps/server/src/app/database/database.module.ts
- [x] 1.6 Domain ports with Request/Response types and tokens: `ChangeSummaryRepository`, `ChangeClassifier`, `SummaryRetryPolicy`, `LlmClient`, `LlmDailyBudget`, `ChangePromptBuilder`, `SummaryAnswerCheck`, `SummarizerLoop` (apps/server/src/domain/summary/) and `PriceParserFallback` (apps/server/src/domain/listing/price-parser-fallback.ts)
- [x] 1.7 Test and add the summary config: cap, attempts, backoff, lease, timeout, concurrency, rate per minute, 429 pause, age at the cap, answer and field lengths, with the defaults in decisions.md (apps/server/src/app/server.config.ts, server.config.test.ts)
- [x] 1.8 Locale keys for the summary line (each change kind, pending, the three reasons, AI mark) and the 24-hour parts (changed mark, "Changed in 24h") (apps/web/src/locales/en.json)

## 2. Classification and the poll's row

Owns: apps/server/src/infra/summary/{change-classifier,prisma-change-summary-repository,not-implemented-price-parser-fallback}*.ts, apps/server/src/infra/polling/competitor-poll.impl*.ts, apps/server/src/infra/listing/listing-normalizer.impl*.ts, apps/server/src/app/polling/** · Depends on: 1 · Done when: npm run check

- [x] 2.1 Test "Price change by code", "Rename by code", "Delisting by code", "Return by code", "First listing by code", "A/B flip by code", "Removed text by code", "Several code changes in one poll", "New tagline goes to the LLM", "Return with a new tagline" (apps/server/src/infra/summary/change-classifier.impl.test.ts)
- [x] 2.2 `ChangeClassifierImpl`: RULE with kinds or LLM from the poll, the poll before, the last listed poll and the competitor's earlier states (apps/server/src/infra/summary/change-classifier.impl.ts)
- [x] 2.3 Test the repository creates a row, takes the oldest due rows of tracked competitors with a lease, parks rows at the cap, and updates a row only while it holds its lease (apps/server/src/infra/summary/prisma-change-summary-repository.int.test.ts)
- [x] 2.4 `PrismaChangeSummaryRepository`: `create`, `find`, `update` with the lease in `where`; the take and the park as raw SQL with `FOR UPDATE SKIP LOCKED` and the join to snapshots and competitors (apps/server/src/infra/summary/prisma-change-summary-repository.ts)
- [x] 2.5 Test "Classification fails in the poll" and that a changed poll writes its row with its finish and a late answer for a swept poll writes none (apps/server/src/infra/polling/competitor-poll.impl.test.ts)
- [x] 2.6 `CompetitorPollImpl`: run the conditional finish and the row (RULE DONE, LLM PENDING, or no source PENDING when classification threw) in `DatabaseTransaction`; wire in apps/server/src/app/polling/polling.module.ts
- [x] 2.7 Test "Unread price stays text" (apps/server/src/infra/listing/listing-normalizer.impl.test.ts)
- [x] 2.8 `NotImplementedPriceParserFallback` (throws) and the normalizer asking it for an unread price and keeping the text when it throws (apps/server/src/infra/summary/not-implemented-price-parser-fallback.ts, apps/server/src/infra/listing/listing-normalizer.impl.ts)

## 3. LLM call, budget and retry policy

Owns: apps/server/src/infra/summary/{openai-compatible-llm-client,change-prompt-builder,prisma-llm-daily-budget,summary-retry-policy,summary-answer-check}*.ts · Depends on: 1 · Done when: npm run check

- [x] 3.1 Test "Configured endpoint" and the mapping of `200`, `429` with and without `Retry-After`, `5xx`, `401`, a timeout and a broken body to the client's outcomes (apps/server/src/infra/summary/openai-compatible-llm-client.int.test.ts, against a local HTTP stub)
- [x] 3.2 `OpenAiCompatibleLlmClient` on `fetch` with `AbortSignal.timeout` and a Zod check of the answer (apps/server/src/infra/summary/openai-compatible-llm-client.ts)
- [x] 3.3 Test "Changed fields first", "A long field sends its changed part" (apps/server/src/infra/summary/change-prompt-builder.impl.test.ts)
- [x] 3.4 `ChangePromptBuilderImpl`: system text, changed fields first, common start and end cut from long fields, texts quoted as data (apps/server/src/infra/summary/change-prompt-builder.impl.ts)
- [x] 3.5 Test "Empty answer", "Too long answer", "Cut off answer" (apps/server/src/infra/summary/summary-answer-check.impl.test.ts)
- [x] 3.6 `SummaryAnswerCheckImpl` (apps/server/src/infra/summary/summary-answer-check.impl.ts)
- [x] 3.7 Test "The cap holds with two summarizers", the give-back on the reserved day and never below 0 (apps/server/src/infra/summary/prisma-llm-daily-budget.int.test.ts)
- [x] 3.8 `PrismaLlmDailyBudget`: `reserve` as one conditional upsert, `release` conditional on `calls > 0` (apps/server/src/infra/summary/prisma-llm-daily-budget.ts)
- [x] 3.9 Test the next status, attempts and `nextAttemptAt` for each outcome: backoff with jitter, `Retry-After`, the next UTC midnight, CAP_REACHED past the age, UNAVAILABLE over the attempts (apps/server/src/infra/summary/summary-retry-policy.impl.test.ts)
- [x] 3.10 `SummaryRetryPolicyImpl` (apps/server/src/infra/summary/summary-retry-policy.impl.ts)

## 4. Summarizer loop, API and wiring

Owns: apps/server/src/infra/summary/summarizer-loop*.ts, apps/server/src/infra/rate/**, apps/server/src/infra/polling/polling-loop.impl*.ts, apps/server/src/infra/snapshot/snapshot-service.impl*.ts, apps/server/src/infra/competitor/competitor-service.impl*.ts, apps/server/src/app/summary/**, apps/server/src/app/app.module.ts, apps/server/test/e2e/** · Depends on: 2, 3 · Done when: npm run check, then npm run test:e2e in the main agent

- [x] 4.1 Take the rate spacing and the `429` pause out of `PollingLoopImpl` into a shared limiter class, one instance per loop, with the polling tests green (apps/server/src/infra/rate/, apps/server/src/infra/polling/polling-loop.impl.ts)
- [x] 4.2 Test "Usable answer is the summary", "One call covers the whole change", "Retry after a failure", "Timeout is a failure", "Unavailable after the last attempt", "Wrong key is a failure" (apps/server/src/infra/summary/summarizer-loop.impl.test.ts)
- [x] 4.3 Test "429 waits as told", "429 in a row pauses all calls", "Cap reached waits for the next day", "Oldest first", "Old change gives up at the cap", "Code-covered change is not given up" (apps/server/src/infra/summary/summarizer-loop.impl.test.ts)
- [x] 4.4 Test "Taken again after a crash", "A row that keeps crashing ends", "Removed competitor waits", "Re-added competitor resumes" (apps/server/src/infra/summary/summarizer-loop.impl.test.ts)
- [x] 4.5 `SummarizerLoopImpl`: take leased rows for the free slots, classify rows with no source, reserve, call, check, write the policy's outcome while the lease holds, park the queue at the cap, `Promise.allSettled` over the slots (apps/server/src/infra/summary/summarizer-loop.impl.ts)
- [x] 4.6 Test "A changed poll carries its summary state", "An LLM summary", "A code summary", "No summary and why", "An unchanged poll has no summary state" (apps/server/src/infra/snapshot/snapshot-service.impl.test.ts) and "The last change of each competitor" (apps/server/src/infra/competitor/competitor-service.impl.test.ts)
- [x] 4.7 `SnapshotServiceImpl` maps the summary fields in one read per page; `CompetitorServiceImpl` adds `lastChange` in one read for the list (apps/server/src/infra/snapshot/snapshot-service.impl.ts, apps/server/src/infra/competitor/competitor-service.impl.ts)
- [x] 4.8 apps/server/src/app/summary/summary.module.ts: wire every summary class, start and stop the loop with the app; import it in apps/server/src/app/app.module.ts
- [x] 4.9 Test "LLM down, polls stored" and "Stored change gets a summary", with the mock LLM's `failNext` (apps/server/test/e2e/llm-change-summary.e2e.test.ts)

## 5. Web: summary line and the 24-hour parts

Owns: apps/web/src/features/timeline/**, apps/web/src/features/competitors/** · Depends on: 1 · Done when: npm run check

- [x] 5.1 Test "An LLM summary line", "A code summary line", "A pending summary line", "Why there is no summary" (apps/web/src/features/timeline/summary-line.test.tsx)
- [x] 5.2 `SummaryLine` component from `summary`, `summaryStatus`, `changes`, `listing` and `previous`, texts from en.json, shown in the changed row of apps/web/src/features/timeline/timeline-item.tsx (apps/web/src/features/timeline/summary-line.tsx)
- [x] 5.3 Test "Marks a change in the last 24 hours", "Changed in 24h filter" (apps/web/src/features/competitors/competitor-list-page.test.tsx)
- [x] 5.4 The changed mark with the time and summary line of `lastChange`, and the "Changed in 24h" filter, on the boards' layout (apps/web/src/features/competitors/competitor-list-page.tsx, a `last-change-cell.tsx` reusing `SummaryLine`)
