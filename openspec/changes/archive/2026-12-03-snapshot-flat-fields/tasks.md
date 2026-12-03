# Tasks

## 1. Contracts and the server's code summary text

Owns: packages/contracts/src/{snapshot,competitor}.ts and their tests, apps/server/src/domain/summary/summary-text.ts, apps/server/src/infra/summary/summary-text.impl.ts and its test, apps/server/src/infra/summary/locales/en.json, apps/server/src/infra/snapshot/snapshot-service.impl.ts and its test, apps/server/src/app/snapshot/snapshot.module.ts, apps/server/test/e2e/{competitor-snapshots,competitors}.e2e.test.ts · Depends on: none · Done when: npm run check

- [x] 1.1 `SnapshotSchema`: flat `title`, `tagline`, `price`, `description` (nullable strings) and `summarySource` (`LLM` | `CODE`, nullable); `LastChangeSchema`: `summarySource`; update `snapshot.test.ts` and `competitor.test.ts` (packages/contracts/src/)
- [x] 1.2 Test "Price change text", "Several kinds in order", "One sentence per kind", "A price without text" (summary-text.impl.test.ts)
- [x] 1.3 `SummaryText` port with `SUMMARY_TEXT` token (domain/summary/summary-text.ts), `SummaryTextImpl` reading `infra/summary/locales/en.json` (infra/summary/summary-text.impl.ts)
- [x] 1.4 Test "Flat listing fields", "Flat fields without a listing", "A changed poll carries its summary state", "An LLM summary", "A code summary", "A reused summary", "No summary and why", "An unchanged poll has no summary state" (snapshot-service.impl.test.ts)
- [x] 1.5 Test "Listed again with a new price" and "A code change in the list" (snapshot-service.impl.test.ts)
- [x] 1.6 `SnapshotServiceImpl`: flat fields from the poll's listing; `summaryState` fills `summary` and `summarySource`, the code text from `SummaryText` with the row's before and after listings read in one states query, for `list` and `lastChanges`; wire `SUMMARY_TEXT` in snapshot.module.ts
- [x] 1.7 e2e: assert the flat fields and a code summary with `summarySource` `CODE` in competitor-snapshots.e2e.test.ts, and `lastChange.summarySource` in competitors.e2e.test.ts

## 2. Web shows the server's summary

Owns: apps/web/src/features/timeline/{summary-line,timeline-item}.tsx, apps/web/src/features/timeline/summary-line.test.tsx, apps/web/src/features/competitors/last-change-cell.tsx, apps/web/src/features/competitors/competitor-list-page.test.tsx, apps/web/src/features/timeline/*.test.tsx fixtures, apps/web/src/locales/en.json · Depends on: 1 · Done when: npm run check

- [x] 2.1 Test "An LLM summary line" and "A code summary line" (summary-line.test.tsx)
- [x] 2.2 `SummaryLine` takes `summary` and `summarySource`, shows the text with the AI mark only for `LLM`; drop the kind lines, `formatPrice` and the `listing`/`previous` props; update timeline-item.tsx and last-change-cell.tsx
- [x] 2.3 Remove `summary.kind` and `summary.kindShort` from apps/web/src/locales/en.json; add the new contract fields to the web test fixtures
