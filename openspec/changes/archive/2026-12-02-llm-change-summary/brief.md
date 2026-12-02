# Brief: llm-change-summary

Kind: flow

## Product

Goal: each change that matters gets a short plain-English summary, or a clear reason why there is none, and the list shows who changed in the last 24 hours, without ever losing a poll and under a daily LLM call cap.

Behaviour:
- A price change, a delisting or return, a rename and a text that went back to an earlier value (an A/B flip) get a summary written by the web app from `locales/`; no LLM call. A price change shows both read prices (amount, currency, period), or the price texts before and after when a side was not read. A removed tagline or description is written by code too. A return compares with the last listing before the delisting: a new tagline or description there goes to the LLM; a first listing after polls that found none is written by code as "now listed".
- A new tagline or description goes to the LLM, one call per changed poll, with the whole change (other changed fields included): one summary per poll. The answer is plain text, asked for in up to 200 characters.
- Until a summary is written the timeline says "Summary pending"; without one it shows why: LLM unavailable, LLM answer unusable (empty, over 300 characters or cut off), daily LLM limit reached. The field diff is always shown in full.
- A slow or failing LLM is retried with a growing pause; failed calls do not count against the cap. When the LLM says "too many requests" the summarizer waits as told, and after three such answers in a row it stops calling for an hour; this never ends a change.
- Over the daily cap the changes wait, oldest first; while the cap is reached, a change whose poll is older than the configured age stops waiting with "daily LLM limit reached".
- Changes stored before this change are summarized like new ones.
- The competitor list marks who changed in the last 24 hours, with the time and summary of the last change and a "Changed in 24h" filter (the boards in `openspec/changes/archive/2026-12-01-listing-polling/design/`).
- The LLM is any OpenAI-compatible endpoint by configuration: the mock by default, Gemini when its key is set in `.env`.
- A price the strict parser cannot read is handed to a price parser fallback; for now the fallback is not implemented, so such a price stays as its text, as today.

Not doing: several competitors in one call, reading prices with the LLM, a cache of LLM answers, the previous summary as context, summaries for `promoBanner` or other ignored fields, a UI to retry, the README (`readme`). The trade-offs of the ideas for later are in `docs/roadmap/backlog.md`.

## Database

```prisma
enum SummarySource {
  RULE
  LLM
}

enum SummaryStatus {
  PENDING
  DONE
  UNUSABLE
  UNAVAILABLE
  CAP_REACHED
}

/// One per changed poll, written by the poll with its finished snapshot; the summarizer's work queue.
model ChangeSummary {
  id            Int            @id @default(autoincrement())
  snapshotId    BigInt         @unique @map("snapshot_id")
  snapshot      Snapshot       @relation(fields: [snapshotId], references: [id], onDelete: Restrict)
  source        SummarySource?
  status        SummaryStatus
  text          String?
  attempts      Int            @default(0)
  nextAttemptAt DateTime       @default(now()) @map("next_attempt_at")
  createdAt     DateTime       @default(now()) @map("created_at")
  updatedAt     DateTime       @updatedAt @map("updated_at")
  deletedAt     DateTime?      @map("deleted_at")

  @@map("change_summaries")
}

/// The LLM calls of one UTC day that count against the cap.
model LlmUsage {
  day       DateTime  @id @db.Date
  calls     Int
  createdAt DateTime  @default(now()) @map("created_at")
  updatedAt DateTime  @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")

  @@map("llm_usage")
}
```
`Snapshot` gets the back relation `summary ChangeSummary?`.
- `snapshots.changed` stays the truth for a change; a changed snapshot has exactly one row. The poll writes it in the transaction of its conditional finish, only when that finish updated the snapshot: `RULE` + `DONE`, or `LLM` + `PENDING`. A late answer for a poll already swept writes nothing.
- `source` is the truth for who writes a summary; only for a `RULE` row the API works out one kind per changed field (price up, renamed, reverted...; or delisted, back, now listed) and its values from the poll outcomes and listing states, and the web app writes one line each. `source` is null only on a row of the migration, or of a poll whose classification threw, until the summarizer classifies it, or when its classification kept failing until the row ended `UNAVAILABLE` (shown like any unavailable summary). `text` is set only on an `LLM` row that is `DONE`.
- `nextAttemptAt` is when a `PENDING` row may be taken; taking it sets now + lease and counts an attempt (`attempts + 1`), so a row whose work keeps throwing or crashing still ends in `UNAVAILABLE`; a `429` or a reached cap gives the attempt back; after an attempt `SummaryRetryPolicy` sets it (backoff, `Retry-After`, the next UTC midnight at the cap).
- `LlmUsage.calls` stays between 0 and the cap: reserved before each call by one conditional upsert (only while under the cap), given back (only while above 0) on the row of the day it was reserved on, in the transaction that records a failed attempt or a `429`. Rows are never deleted (one a day).
- Waiting rows of a removed competitor are skipped until the id is added again.
Migration: new tables, generated by Prisma; one `INSERT ... SELECT` added by hand at its end gives each changed snapshot already stored a `PENDING` row with no `source`, 0 attempts and `next_attempt_at`, `created_at`, `updated_at` set to now (the one hand edit, only in this migration). Listing states and their prices are untouched.

## Data flow

### The poll records a changed snapshot

```mermaid
flowchart LR
  poll["Poll"] -- "changed listing" --> p(("Finish the poll"))
  states[("listing_states")] -- "before, after and earlier values" --> p
  snaps[("snapshots")] -- "the poll before, the last listed one for a return" --> p
  p -- "1. finish while POLLING (outcome, stateId, changed)" --> snaps
  p -- "by the changed fields, if the finish updated it" --> k{"Who writes it?"}
  k -- "2. code (+row, RULE, DONE)" --> sums[("change_summaries")]
  k -- "2. LLM (+row, LLM, PENDING)" --> sums
  k -- "2. classification threw (+row, no source, PENDING)" --> sums
```
1 and 2 in one transaction. The listing state is written before it, as today (reused by hash).

### The summarizer takes a due change

```mermaid
flowchart LR
  loop["Summarizer"] -- "free slots, the rate allows calls now, not paused" --> p(("Take the oldest due changes"))
  sums[("change_summaries")] -- "PENDING, nextAttemptAt passed, skip locked" --> p
  snaps[("snapshots")] -- "poll order (oldest snapshot id first)" --> p
  comps[("competitors")] -- "tracked (not removed)" --> p
  p -- "1. lease up to the free slots (nextAttemptAt = now + lease, attempts + 1)" --> sums
```
One statement for all the free slots, right before the calls. A crash leaves the lease to run out, and the row is taken again.

### The summarizer works on the leased change

```mermaid
flowchart LR
  loop["Summarizer"] -- "a leased change" --> p(("Summarize it"))
  snaps[("snapshots")] -- "the poll, the one before, the last listed one" --> p
  states[("listing_states")] -- "before, after and earlier values" --> p
  p -- "1. attempts over the limit, after crashes (UNAVAILABLE)" --> sums[("change_summaries")]
  p -- "1. no source yet: code covers it (RULE, DONE), else LLM" --> sums
  p -- "2. reserve a call (calls + 1 while under the cap)" --> usage[("llm_usage")]
  p -- "by the reservation and the answer, via SummaryRetryPolicy" --> k{"Outcome?"}
  k -- "3. cap reached, poll older than the age (CAP_REACHED)" --> sums
  k -- "3. cap reached (attempts - 1, nextAttemptAt = next UTC midnight)" --> sums
  k -- "3. usable (text, DONE)" --> sums
  k -- "3. empty, over 300 characters or cut off (UNUSABLE)" --> sums
  k -- "3. failed or threw, attempts left (nextAttemptAt = backoff)" --> sums
  k -- "3. last attempt failed or threw (UNAVAILABLE)" --> sums
  k -- "3. 429 (attempts - 1, nextAttemptAt = Retry-After or backoff)" --> sums
  k -- "3. failed or 429: give the call back (calls - 1)" --> usage
```
Every write to the row holds only while the row is still `PENDING` with this lease; otherwise the outcome is dropped and logged. Step 1 ends there when the row is over the attempt limit or code covers it. The call runs between 2 and 3, outside any transaction; 3 is one transaction.

### The summarizer parks the queue at the cap

```mermaid
flowchart LR
  loop["Summarizer"] -- "a reservation found the cap reached" --> p(("Park the waiting changes"))
  sums[("change_summaries")] -- "PENDING with source LLM, nextAttemptAt passed (not leased), tracked competitor" --> p
  snaps[("snapshots")] -- "poll time" --> p
  p -- "1. poll older than the age (CAP_REACHED)" --> sums
  p -- "1. the rest (nextAttemptAt = next UTC midnight)" --> sums
```
One conditional update per outcome, for all rows at once; leased rows finish on their own, and rows with no `source` keep being taken, so code-covered ones still end `DONE`.

States of `change_summaries.status`:
```mermaid
stateDiagram-v2
  [*] --> DONE: code covers it
  [*] --> PENDING: needs the LLM, classification threw, or stored before this change
  PENDING --> DONE: code covers an unclassified one, or usable answer
  PENDING --> PENDING: failed with attempts left, 429, or cap reached
  PENDING --> UNUSABLE: unusable answer
  PENDING --> UNAVAILABLE: last attempt failed, or taken over the attempt limit
  PENDING --> CAP_REACHED: needs the LLM, cap reached, poll older than the age
  DONE --> [*]
  UNUSABLE --> [*]
  UNAVAILABLE --> [*]
  CAP_REACHED --> [*]
```
Lost: nothing is deleted. A failed insert of the row rolls back the poll's finish, and the sweep ends that poll as interrupted, as a failed finish does today. A call reserved when the server crashes, or when the write after the call fails, is not given back (the row is taken again once its lease runs out), so that day's cap is one call smaller. An answer that comes back after its lease ran out, or an unusable one, is dropped and logged (the call is counted).

## Technical

New:
- a summarizer loop in the server, apart from polling, with a few calls at once under a per-minute rate; the rate spacing and the pause after `429` are taken out of the polling loop as shared code, while each loop keeps its own limiter and pause;
- `SummaryRetryPolicy` (domain): from the outcome, attempts, `Retry-After`, the poll time and now it returns the next status, attempts and `nextAttemptAt`; how the next attempt is chosen lives only there;
- a change classifier (domain), used by the poll and by the summarizer for migrated rows;
- `LlmDailyBudget` (`reserve`, `release`), an `LlmClient` port with an OpenAI-compatible adapter on plain `fetch` (no library), a `ChangePromptBuilder` that sends only the changed part of long fields;
- `PriceParserFallback`, a port whose only adapter throws "not implemented"; the normalizer catches it and keeps the price as text;
- in the contracts, a summary state on each snapshot (`summary` holds only LLM text, code-covered ones carry a kind with values per changed field) and the last change on each list item.
Exceptions to `.claude/rules/backend.md`: the poll's finish and the `change_summaries` row share one transaction across features; the reservation, the take and the park are raw SQL inside their adapters, and the take and the park join `snapshots` and `competitors` (poll order and time, removed competitors); the migration has one hand-added `INSERT`.
Limits, configurable: daily cap 2000 from midnight UTC, 3 attempts, a change waits at most 24 hours at the cap, a pause of 1 hour after 3 `429` in a row; the rest in `decisions.md`.
Risks: the poll's finish now also classifies the change; the listing text could try to steer the model (quoted as data, the answer checked, shown as plain text); a wrong key or model ends in UNAVAILABLE; while the LLM keeps answering `429` the changes wait. The cap holds across server processes, the rate and the pause only within one. A take that makes no call (a migrated row code covers) still uses a rate slot, and the migrated changes, being oldest, go before new ones until they are done.
Capabilities: `change-summary` (new), `competitor-timeline` (modified), `competitor-tracking` (modified).

## To confirm
