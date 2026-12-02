# Brief: summary-by-two-snapshots

Kind: flow

## Product

Goal: a change is the pair "listing before → listing after", decided once when the poll is stored, so the summary describes exactly that pair and the list and the timeline read it without recomputing anything.

Behaviour:
- Code writes the summary only for a change of the price alone, a removed tagline or description, a delisting, a first listing, or a return with nothing else changed (or only those).
- A changed title or a changed (not removed) tagline or description sends the whole change, every changed field together, to the LLM in one call.
- A change whose pair (before, after) already has a usable LLM summary for that competitor gets its text at once, with no call and nothing counted against the cap, even when the cap is reached.
- A text that goes back to an earlier value is a new pair: one LLM call, then its repeats reuse it (a repeat stored while the first is still waiting gets its own call).
- A listing stays stored while any poll found it within the retention or a kept poll or summary uses it.
- The competitor list and the timeline read the kinds and the text stored with the change; the timeline's "before" view stays as it is.

Not doing:
- No "went back to an earlier text" by code (`TAGLINE_REVERTED`, `DESCRIPTION_REVERTED`) and no "renamed" by code (`RENAMED`).
- No reuse across competitors. No change to the cap, the retries, the summarizer concurrency, the timeline's `previous`, `/current` or `/prices`.

## Database

```prisma
enum ChangeKind {
  PRICE_CHANGED
  DELISTED
  BACK
  NOW_LISTED
  TAGLINE_REMOVED
  DESCRIPTION_REMOVED
}

model ChangeSummary {
  id                Int            @id @default(autoincrement())
  snapshotId        BigInt         @map("snapshot_id")
  /// A copy of the poll's start: a foreign key to a partitioned table holds the partition key. Never changes.
  snapshotCreatedAt DateTime       @map("snapshot_created_at")
  snapshot          Snapshot       @relation(fields: [snapshotId, snapshotCreatedAt], references: [id, createdAt], onDelete: Restrict)
  /// The listing the change is compared with: the poll before, or the last listing before a delisting; null when none.
  beforeStateId     Int?           @map("before_state_id")
  beforeState       ListingState?  @relation("ChangeBefore", fields: [beforeStateId], references: [id], onDelete: Restrict)
  /// The listing the poll found; null when it was not listed.
  afterStateId      Int?           @map("after_state_id")
  afterState        ListingState?  @relation("ChangeAfter", fields: [afterStateId], references: [id], onDelete: Restrict)
  /// What code wrote; empty for an LLM summary.
  kinds             ChangeKind[]   @default([])
  source            SummarySource
  status            SummaryStatus
  text              String?
  attempts          Int            @default(0)
  nextAttemptAt     DateTime       @default(now()) @map("next_attempt_at")
  createdAt         DateTime       @default(now()) @map("created_at")
  updatedAt         DateTime       @updatedAt @map("updated_at")
  deletedAt         DateTime?      @map("deleted_at")

  @@unique([snapshotId, snapshotCreatedAt])
  @@map("change_summaries")
}

model ListingState {
  id             Int             @id @default(autoincrement())
  competitorId   String          @map("competitor_id")
  competitor     Competitor      @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  hash           String
  title          String?
  tagline        String?
  description    String?
  priceText      String?         @map("price_text")
  priceAmount    Decimal?        @map("price_amount") @db.Decimal(12, 2)
  priceCurrency  String?         @map("price_currency")
  pricePeriod    PricePeriod?    @map("price_period")
  raw            Json
  /// When a poll last found this listing or compared with it; the cleanup keeps a state used within the retention.
  usedAt         DateTime        @default(now()) @map("used_at")
  snapshots      Snapshot[]
  changesBefore  ChangeSummary[] @relation("ChangeBefore")
  changesAfter   ChangeSummary[] @relation("ChangeAfter")
  createdAt      DateTime        @default(now()) @map("created_at")
  updatedAt      DateTime        @updatedAt @map("updated_at")
  deletedAt      DateTime?       @map("deleted_at")

  @@unique([competitorId, hash])
  @@map("listing_states")
}
```
Copies on purpose, written once in the poll's transaction and never re-derived; the row is the truth after that: `beforeStateId` and `kinds` freeze the classification of the pair; `afterStateId` repeats `snapshots.state_id`, so the summarizer and the reuse read one unpartitioned table; a reused `text` is copied, since the row it came from may expire first.
`source` is the truth of who writes the text (RULE: code; LLM: the model or a reused answer); `kinds` follows it, non-empty exactly when `source` is RULE.
`kinds` is a list in the row: it is always read whole with its summary and never filtered by one kind.
Rules kept by the server, not by CHECK constraints (the project keeps business rules out of the database): an LLM row has both state ids; both states belong to the poll's competitor; `afterStateId` is null only with `DELISTED`, `beforeStateId` only with `NOW_LISTED`.
Migration: new enum and columns, applied to an empty database: before deploying, the database volume is reset (every table, competitors included; no real data yet), locally and on the host, as a step in the README. Tests start from fresh databases. No code supports rows from before it.

## Data flow

### Every poll that gets a listing marks it, and a changed one gets its summary row

```mermaid
flowchart LR
  loop["Polling loop"] -- "the listing" --> p(("Store the poll and classify its change"))
  snapshots[("snapshots")] -- "the poll before, last listed poll" --> p
  states[("listing_states")] -- "the before listing" --> p
  summaries[("change_summaries")] -- "a done LLM row with the same pair" --> p
  p -- "1. mark the listing used, add it when new (usedAt)" --> states
  p -- "2. mark the before listing used, only when changed (usedAt)" --> states
  p -- "3. finish the poll (status, state, changed)" --> snapshots
  p -- "4. done by code (+row, pair, RULE, kinds), only for code kinds" --> summaries
  p -- "4. done, reused text (+row, pair, LLM, text), only when a done pair exists" --> summaries
  p -- "4. pending (+row, pair, LLM), otherwise" --> summaries
```
Writes 3 and 4 in one transaction, 4 only for a changed poll. Each mark is one statement by id or by (competitor, hash), so a marked listing is never deleted under the poll. Classification is plain code and cannot fail. A failed reuse lookup stores the poll with its summary pending; a failed read of the poll before or the last listing fails the poll's storage, as today.

### The summarizer writes an LLM summary

```mermaid
flowchart LR
  sum["Summarizer"] -- "takes a pending row" --> p(("Ask the LLM about the pair"))
  summaries[("change_summaries")] -- "a pending LLM row and its pair" --> p
  states[("listing_states")] -- "the before and after listings" --> p
  snapshots[("snapshots")] -- "the row's poll, for its competitor, as today" --> p
  competitors[("competitors")] -- "tracked or removed, as today" --> p
  p -- "1. count the call (calls)" --> usage[("llm_usage")]
  p -- "2. end or retry, as today (status, text, attempts, nextAttemptAt)" --> summaries
```

### A user opens the competitor list or a timeline

```mermaid
flowchart LR
  user["User"] -- "opens the page" --> p(("Read the changes and their summaries"))
  snapshots[("snapshots")] -- "the polls and the poll before each change" --> p
  summaries[("change_summaries")] -- "kinds, text, status" --> p
  states[("listing_states")] -- "the listings of the polls" --> p
```

### The midnight job deletes the listings nothing uses

```mermaid
flowchart LR
  job["Partition job"] -- "the retention" --> p(("Delete the listings unused for a retention"))
  snapshots[("snapshots")] -- "kept polls that use a listing" --> p
  summaries[("change_summaries")] -- "kept summaries that use a listing" --> p
  p -- "1. delete, only when used before the retention (usedAt)" --> states[("listing_states")]
```
The `usedAt` test sits on the deleted row itself, so Postgres rechecks it against a mark committed while the delete waits.

States:
```mermaid
stateDiagram-v2
  [*] --> DONE: poll, by code or reused text
  [*] --> PENDING: poll, for the LLM
  PENDING --> DONE: usable answer
  PENDING --> UNUSABLE: unusable answer
  PENDING --> UNAVAILABLE: last attempt failed
  PENDING --> CAP_REACHED: old and the cap is reached
  DONE --> [*]
  UNUSABLE --> [*]
  UNAVAILABLE --> [*]
  CAP_REACHED --> [*]
```
New: an LLM row can start DONE with a reused text.

Lost: the code summary line keeps reading its from/to values from the timeline's `previous`, so a return shows "price changed" without values, as today; a listing state is deleted only when no poll used it within the retention and no kept poll or summary uses it (before: by its creation time and kept polls only); all data from before this change, competitors included, is emptied on deploy, decided by the user; at the retention edge, the oldest kept change of a competitor can show its code line and field diff against itself, since its poll before expired (its stored kinds stay right).

## Technical

New:
- The classifier takes only the before and after listings and whether the poll before was a delisting; `ChangeHistory`, its 50-change window and the `anchors` read of `newestPerCompetitor` are deleted.
- The scenario "Code-covered change is not given up" goes: code rows are written DONE by the poll, so only LLM rows can end at the cap.
- Contract: `ChangeKind` loses `RENAMED`, `TAGLINE_REVERTED`, `DESCRIPTION_REVERTED`.
- The poll's second try after a state deleted under it (`finishOnLiveState`) is deleted: the cleanup skips states marked used within the retention.

Risks:
- Two polls with the same new pair at once both call the LLM: the reuse is a read, not a lock; rare and costs one call.
- The midnight cleanup can delete the before listing between the poll's read of it and its mark, only when it was last used exactly a retention ago: the mark changes no row and the poll is not stored, it ends interrupted. Decided by the user.

Capabilities: `change-summary` (modified), `competitor-timeline` (modified), `listing-polling` (modified)

## To confirm


