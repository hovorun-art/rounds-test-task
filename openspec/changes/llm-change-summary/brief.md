# Brief: llm-change-summary

Kind: flow

## Product

Goal: each change that matters gets a short plain-English summary, or a clear reason why there is none, and the list shows who changed in the last 24 hours, without ever losing a poll and under a daily LLM call cap.

Behaviour:
- A price change, a delisting or return, a rename and a text that went back to an earlier value (an A/B flip) get a summary written by the web app from `locales/`; no LLM call. A price change shows the price texts before and after unless both sides read to different amounts. A return compares with the listing before the delisting: a new tagline or description there goes to the LLM.
- A new tagline or description goes to the LLM, one call per changed poll, with the whole change (other changed fields included): one summary per poll.
- A price the parser cannot read goes to the LLM once per distinct price text, in the same call when its poll also needs a summary; the price chart and fields show what it read.
- Until a summary is written the timeline says "Summary pending"; without one it shows why: LLM unavailable, LLM answer unusable, daily LLM limit reached. The field diff is always shown in full.
- A slow or failing LLM is retried with a pause; failed calls do not count against the cap.
- Over the daily cap the changes wait, oldest first; while the cap is reached, a change whose poll is older than the configured age stops waiting with "daily LLM limit reached".
- The competitor list marks who changed in the last 24 hours, with the time and summary of the last change and a "Changed in 24h" filter (the boards in `openspec/changes/archive/2026-12-01-listing-polling/design/`).
- The LLM is any OpenAI-compatible endpoint by configuration: the mock by default, Gemini when its key is set in `.env`.

Not doing: several competitors in one call, summaries for `promoBanner` or other ignored fields, summaries for polls of removed competitors (they are taken once the id is added again), a UI to retry, the README (`readme`).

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

enum PriceReadingStatus {
  PENDING
  DONE
  UNUSABLE
  UNAVAILABLE
}

enum LlmCallOutcome {
  ANSWERED
  UNUSABLE
  FAILED
}

/// One per changed poll of a tracked competitor, created by the summarizer, never by the poll.
model ChangeSummary {
  id            Int           @id @default(autoincrement())
  snapshotId    BigInt        @unique @map("snapshot_id")
  snapshot      Snapshot      @relation(fields: [snapshotId], references: [id], onDelete: Restrict)
  source        SummarySource
  status        SummaryStatus
  text          String?
  attempts      Int           @default(0)
  nextAttemptAt DateTime?     @map("next_attempt_at")
  createdAt     DateTime      @default(now()) @map("created_at")
  updatedAt     DateTime      @updatedAt @map("updated_at")
  deletedAt     DateTime?     @map("deleted_at")

  @@map("change_summaries")
}

/// What the LLM read from a price text the parser could not read.
model PriceReading {
  id            Int                @id @default(autoincrement())
  text          String             @unique
  status        PriceReadingStatus
  amount        Decimal?           @db.Decimal(12, 2)
  currency      String?
  period        PricePeriod?
  attempts      Int                @default(0)
  nextAttemptAt DateTime?          @map("next_attempt_at")
  createdAt     DateTime           @default(now()) @map("created_at")
  updatedAt     DateTime           @updatedAt @map("updated_at")
  deletedAt     DateTime?          @map("deleted_at")

  @@map("price_readings")
}

/// Every answered or failed call to the LLM, written once its answer is in.
model LlmCall {
  id        Int            @id @default(autoincrement())
  inputHash String         @map("input_hash")
  calledAt  DateTime       @map("called_at")
  outcome   LlmCallOutcome
  answer    String?
  createdAt DateTime       @default(now()) @map("created_at")
  updatedAt DateTime       @updatedAt @map("updated_at")
  deletedAt DateTime?      @map("deleted_at")

  @@map("llm_calls")
}
```
`Snapshot` gets the back relation `summary ChangeSummary?`.
- `source` is the truth for who writes a summary, decided once. A `RULE` row is `DONE` with no `text` and no attempts; only for it the API works out the kind (price up, delisted, reverted...) and its values from the poll outcomes and listing states.
- `ChangeSummary.text` is set only on an `LLM` row that is `DONE`: the summary as written, a copy on purpose of the parsed `llm_calls.answer`, which stays the cache.
- `PriceReading` `amount`, `currency`, `period` are set only when `DONE`; `DONE` with no amount means "not a price"; a free price has amount 0 and no currency, as the parser does.
- A price is the listing state's own when the parser read it, else the reading of its text.
- `LlmCall.calledAt` is when the call was sent; the cap counts the calls not `FAILED` with `calledAt` since midnight UTC. `answer` is null when `FAILED`; an `ANSWERED` call is the cache for the same input hash. A call older than 90 days is soft-deleted, so it stops being a cache.
- An `UNAVAILABLE` reading reopens once its `updatedAt` (untouched while `UNAVAILABLE`) is older than the configured pause, 24 hours by default, while a tracked competitor has its text.
- Waiting rows of a removed competitor are skipped until it is added again; a reading waits while any tracked competitor has its text.
Migration: new tables only; changed polls and listing states already stored are taken by the summarizer like new ones.

## Data flow

One summarizer runs in the server process, one LLM call at a time.

### The summarizer takes a changed poll that has no summary row yet

```mermaid
flowchart LR
  loop["Summarizer"] -- "every few seconds" --> p(("Decide who writes the summary"))
  snaps[("snapshots")] -- "changed polls of tracked competitors, no row" --> p
  states[("listing_states")] -- "before, after and earlier values" --> p
  p -- "by the changed fields" --> k{"Who writes it?"}
  k -- "1. code (+row, RULE, DONE)" --> sums[("change_summaries")]
  k -- "1. LLM (+row, LLM, PENDING)" --> sums
```

### The summarizer queues a price text the parser could not read

```mermaid
flowchart LR
  loop["Summarizer"] -- "every few seconds" --> p(("Queue the unread price text"))
  states[("listing_states")] -- "unread price text of a tracked competitor" --> p
  p -- "by its text" --> k{"Reading of that text?"}
  k -- "1. none (+row, PENDING)" --> prices[("price_readings")]
  k -- "1. UNAVAILABLE a day ago: reopen (PENDING, attempts 0)" --> prices
```

### The summarizer asks the LLM for the oldest waiting change

```mermaid
flowchart LR
  loop["Summarizer"] -- "under the cap" --> p(("Ask the LLM for one change"))
  sums[("change_summaries")] -- "oldest due PENDING of a tracked competitor" --> p
  snaps[("snapshots")] -- "the poll and the one before" --> p
  states[("listing_states")] -- "before and after" --> p
  prices[("price_readings")] -- "waiting reading of the new price" --> p
  calls[("llm_calls")] -- "calls today, cached answer" --> p
  p -- "1. log the call, unless cached (+row)" --> calls
  p -- "by the answer" --> k{"Answer?"}
  k -- "2. usable (text, DONE)" --> sums
  k -- "2. failed, attempts left (attempts, nextAttemptAt)" --> sums
  k -- "2. last attempt failed (UNAVAILABLE)" --> sums
  k -- "2. empty, too long or broken JSON (UNUSABLE)" --> sums
  k -- "3. price or not a price in the JSON (amount, DONE), if its reading waits" --> prices
```
All in one transaction after the answer. A plain-text answer, or JSON with no price field, is the summary; the reading then stays `PENDING`, as on a failed call.

### The summarizer asks the LLM for a waiting price alone

```mermaid
flowchart LR
  loop["Summarizer"] -- "under the cap, no change waiting" --> p(("Ask the LLM to read one price"))
  prices[("price_readings")] -- "oldest due PENDING, text of a tracked competitor" --> p
  calls[("llm_calls")] -- "calls today, cached answer" --> p
  p -- "1. log the call, unless cached (+row)" --> calls
  p -- "by the answer" --> k{"Answer?"}
  k -- "2. price or not a price (amount, DONE)" --> prices
  k -- "2. failed, attempts left (attempts, nextAttemptAt)" --> prices
  k -- "2. last attempt failed (UNAVAILABLE)" --> prices
  k -- "2. not JSON or no price (UNUSABLE)" --> prices
```
All in one transaction after the answer.

### The summarizer gives up on changes that waited too long at the cap

```mermaid
flowchart LR
  loop["Summarizer"] -- "every few seconds" --> p(("Give up on old waiting changes"))
  calls[("llm_calls")] -- "cap reached today" --> p
  snaps[("snapshots")] -- "poll time" --> p
  sums[("change_summaries")] -- "PENDING of a tracked competitor, poll older than the age" --> p
  p -- "1. daily limit reached (CAP_REACHED)" --> sums
```

### The summarizer retires calls older than 90 days

```mermaid
flowchart LR
  loop["Summarizer"] -- "once a day" --> p(("Retire old calls"))
  calls[("llm_calls")] -- "calls sent over 90 days ago" --> p
  p -- "1. soft-delete them (deletedAt)" --> calls
```

States of `change_summaries.status` (a changed poll with no row yet reads as pending):
```mermaid
stateDiagram-v2
  [*] --> DONE: code covers it
  [*] --> PENDING: needs the LLM
  PENDING --> PENDING: call failed, attempts left
  PENDING --> DONE: usable answer
  PENDING --> UNUSABLE: unusable answer
  PENDING --> UNAVAILABLE: last attempt failed
  PENDING --> CAP_REACHED: cap reached, poll older than the age
  DONE --> [*]
  UNUSABLE --> [*]
  UNAVAILABLE --> [*]
  CAP_REACHED --> [*]
```

States of `price_readings.status`:
```mermaid
stateDiagram-v2
  [*] --> PENDING: unread text first seen
  PENDING --> PENDING: call failed, attempts left
  PENDING --> DONE: price or not a price
  PENDING --> UNUSABLE: unusable answer
  PENDING --> UNAVAILABLE: last attempt failed
  UNAVAILABLE --> PENDING: the configured pause passed
  DONE --> [*]
  UNUSABLE --> [*]
```
Lost: calls older than 90 days stop serving as a cache (soft-deleted, kept like the rest of the history; removing rows for good belongs to `production-capacity`). Polls and listing states are never touched; a change without a summary keeps its diff and its reason. Reopening a reading resets its attempts (the earlier calls stay in `llm_calls`).

## Technical

New: a summarizer loop in the server, apart from polling (the queue is the rows, so a restart loses nothing); an LLM client port with an OpenAI-compatible adapter on plain `fetch` with a timeout (no library); a summary state on each snapshot (`summary` holds only LLM text, code-covered ones carry a kind with values) and the last change on each list item in the contracts.
Risks: Gemini's free tier limits requests per minute: one call at a time, a `429` is a failed attempt retried with a pause. A call is logged once answered, so a crash during a call leaves it uncounted: at most one call over the cap. Two server processes would each run a summarizer; this change assumes one.
Capabilities: `change-summary` (new), `competitor-timeline` (modified), `competitor-tracking` (modified).

## To confirm
