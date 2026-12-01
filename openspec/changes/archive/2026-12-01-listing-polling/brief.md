# Brief: listing-polling

Kind: flow

## Product

Goal: every tracked competitor is polled on an interval within the source's rate limit, every poll is kept, and a user sees them on a timeline with the ones that changed something that matters marked.

Behaviour:
- The server polls each tracked competitor once per interval (configurable, default 15 minutes), at most 4 requests per second (configurable); a `429` pauses all polling for its `Retry-After`. When the competitors do not fit the rate the cycle stretches (6000: about 25 minutes).
- Every poll is kept: a listing, "not listed" (`404`), or a failure with its reason (timeout, unreachable, an error status, an unreadable answer, still rate limited at its deadline, interrupted by a server crash or a failed save).
- What matters: title, tagline, description and price, compared after normalizing text (spaces, HTML entities) and price (`$39/mo` equals `$39.00/mo`, a free price is 0); every other field is ignored. A field missing, empty or `null` counts as removed.
- A poll is `changed` when one of those differs from the last listing, or the competitor got delisted or came back; the first poll of a competitor and a failed poll are never `changed`, and failed polls are skipped by the comparison. A price the strict parser cannot read (periods other than month and year included) keeps only its text and is compared as text.
- `GET /api/competitors/:id/snapshots` returns the finished polls newest first (`404` for an id not tracked now), filterable to changed polls; a changed poll carries the listing before it, a failed one its failure reason. The competitor list takes the design's look, links each id to its timeline and shows its last poll (OK, failed with the reason, not found, no polls yet); its 24-hour parts wait for the summaries.
- The timeline view follows the design canvas (desktop only, its look included): a header with the current price and its chart, "All polls / Changes only", runs of unchanged polls folded into "N polls, no change", a changed poll with each changed field before and after (text changes marked word by word), a failed or not-listed poll with its reason, and the loading, empty, error and not-found states.
- Above the chart a "Current listing" card shows the last listing (title, tagline, price with its parsed amount, currency and period, description with a full-text toggle), when each field got its value ("since Nov 27", or "Changed Today, 03:16" when that was in the last 24 hours) and how fresh it is ("Live · as of" the last poll); when the last poll was not listed it says since when and how many polls in a row, when it failed it gives the reason, and either way it still shows the last listing with its time.

Not doing:
- LLM summaries and the "changed in the last 24 hours" mark (`llm-change-summary`), so the design's summary line and 24-hour filter wait for it; the design's mobile layout; its promo banner row; the LLM price fallback; `promoBanner`; deleting polls older than 90 days; several server instances polling at once.

## Database

```prisma
model ListingState {
  id            Int          @id @default(autoincrement())
  competitorId  String       @map("competitor_id")
  competitor    Competitor   @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  hash          String
  title         String?
  tagline       String?
  description   String?
  priceText     String?      @map("price_text")
  priceAmount   Decimal?     @map("price_amount") @db.Decimal(12, 2)
  priceCurrency String?      @map("price_currency")
  pricePeriod   PricePeriod? @map("price_period")
  raw           Json
  snapshots     Snapshot[]
  createdAt     DateTime     @default(now()) @map("created_at")
  updatedAt     DateTime     @updatedAt @map("updated_at")
  deletedAt     DateTime?    @map("deleted_at")

  @@unique([competitorId, hash])
  @@map("listing_states")
}

model Snapshot {
  id            BigInt        @id @default(autoincrement())
  competitorId  String        @map("competitor_id")
  competitor    Competitor    @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  status        PollStatus
  fetchedAt     DateTime?     @map("fetched_at")
  outcome       PollOutcome?
  failure       FailureReason?
  stateId       Int?          @map("state_id")
  state         ListingState? @relation(fields: [stateId], references: [id], onDelete: Restrict)
  changed       Boolean?
  createdAt     DateTime      @default(now()) @map("created_at")
  updatedAt     DateTime      @updatedAt @map("updated_at")
  deletedAt     DateTime?     @map("deleted_at")

  @@map("snapshots")
}

enum PollStatus {
  POLLING
  POLLED
}

enum PollOutcome {
  LISTED
  NOT_LISTED
  FAILED
}

enum FailureReason {
  TIMEOUT
  UNREACHABLE
  ERROR_STATUS
  UNREADABLE
  RATE_LIMITED
  INTERRUPTED
}

enum PricePeriod {
  MONTH
  YEAR
}
```
`Competitor` gains the back relations `states` and `snapshots`.
- A state is one distinct normalized listing of a competitor, stored once with the raw answer that first produced it (`raw` is kept so a better parser or the `promoBanner` decision can reprocess history later); its text columns hold normalized text, `priceText` the normalized price text of that first answer (shown), the parsed price the value compared. `hash` covers title, tagline, description and the parsed price (amount, currency, period), or `priceText` when there is no parsed price.
- Kept on purpose: `Snapshot.competitorId` repeats its state's competitor for a listed poll (a failed or not-listed poll has no state, and the timeline and "due" reads go by it); `changed` is decided at poll time, because the summaries pick polls by it and a later rule change must not rewrite past marks; `status` is the poll's progress (finished means not `POLLING`), which the summaries extend; `outcome` is the truth for what the source answered; `stateId` (for `LISTED`) and `failure` (for `FAILED`) are its detail, written in the same update.
- Server rules (no database constraints): at most one `POLLING` poll per competitor (the single loop reads "due" and adds the poll); a `POLLING` poll has no answer yet (`fetchedAt`, `outcome`, `changed` empty); a finished one has all three (`fetchedAt` is when it finished, the sweep's time for `INTERRUPTED`; a failed poll is never `changed`); a `LISTED` poll has a state of its own competitor, the others none; `failure` only on `FAILED`. PROCESSING and READY come with the summaries (`llm-change-summary`), for changed polls only. A poll's start is its `createdAt` (the row is added when the request starts).
- `updatedAt` and `deletedAt` follow the project rule for every model: a poll's `updatedAt` moves with its finishing update (`fetchedAt` is the domain time and the truth); a state is never updated; nothing sets `deletedAt`.
Migration: new tables only.

## Data flow

### The poller polls a competitor that is due

```mermaid
flowchart LR
  src["Listing source"] -- "3. the answer" --> p(("Poll the competitor and store the answer"))
  comps[("competitors")] -- "1. tracked ids" --> p
  snaps[("snapshots")] -- "1. polls started in the interval or POLLING; 4. last finished poll not FAILED" --> p
  states[("listing_states")] -- "4. its listing (to compare and fill)" --> p
  p -- "2. a poll in progress (+snapshots row, POLLING)" --> snaps
  p -- "5. find or add the state (+listing_states row), for a listing" --> states
  p -- "6. answer, state, changed (POLLED), only if still POLLING" --> snaps
```
Due: tracked, no poll started within the interval, and no poll `POLLING` whatever its age; the due ones go oldest last poll start first (never polled first), so none starves when the cycle stretches. A `429` keeps the same `POLLING` poll and asks again after the wait while a request can still end by the poll's deadline (a configured time from its start, at least the request timeout; no request starts later than the deadline minus the request timeout); then the poller finishes it as `FAILED`, `RATE_LIMITED`. Not one transaction: a state left without its poll is reused by hash.

### The poller finishes a poll that got stuck

```mermaid
flowchart LR
  snaps[("snapshots")] -- "1. POLLING polls started over the deadline plus a margin ago" --> p(("Finish the stuck poll"))
  p -- "2. FAILED, interrupted (POLLED), only if still POLLING" --> snaps
```
Covers a crash or a failed save (a running poll finishes itself by its deadline); the "only if still `POLLING`" write means a late answer and the sweep never both finish one poll.

States of a poll:
```mermaid
stateDiagram-v2
  [*] --> POLLING: the poller starts it
  POLLING --> POLLED: the answer is stored
  POLLING --> POLLED: stuck past the deadline plus a margin (FAILED, interrupted)
  POLLED --> [*]
```
Whether a competitor is listed (read from its last finished poll that was not `FAILED`):
```mermaid
stateDiagram-v2
  [*] --> LISTED: a listing answered
  [*] --> NOT_LISTED: 404 answered
  LISTED --> NOT_LISTED: 404 answered (changed)
  NOT_LISTED --> LISTED: a listing answered (changed)
```
Lost, on purpose: the raw answers after the first one of each state (they differ only in noise such as `requestId`, `viewerCount`, `promoBanner`); the original text before normalization and later price formats of the same state (the state keeps its first); the body of an answer that is not a listing (`404`, an error status, an unreadable body), of which only the outcome and the reason are kept. Rows are never overwritten or deleted.

## Technical

New:
- A poller in the server: one loop, requests spaced by the rate (`POLL_INTERVAL_SECONDS`, `SOURCE_REQUESTS_PER_SECOND`); a listing-source HTTP client with a request timeout.
- `entities` 9.0.0 decodes HTML entities in the text before it is compared and stored; the decoded text is only ever shown as text, never inserted as HTML.
- `GET /api/competitors/:id/snapshots` (with a changed-only filter) and `GET /api/competitors/:id/prices` (the price at each change, for the chart), `GET /api/competitors/:id/current` (the last listing, when each field got its value, and the last poll with its not-listed run), and their contracts; the web timeline view, styled from the design canvas in plain CSS (`src/styles.css`), every text from the locale files; `react-router` 8.5.3 moves between the list and the timeline.
Risks:
- The source hangs up to 60 s: the request timeout makes it a failed poll, so one competitor never holds up the loop.
- 52 million polls in 90 days: a poll row holds no text, about 6-7 GB in 90 days.
- A competitor removed while its poll runs still gets that one poll stored; harmless, its history is kept anyway.
- The source leaves out a field in about 3% of answers: each such answer is a `changed` poll (removed, then back). Accepted for now; the roadmap keeps the question.
- A later change of the normalization rules changes hashes: that change merges the states that then share a hash and repoints their polls, or every competitor gets one false `changed`.
Capabilities: `listing-polling` (new), `competitor-timeline` (new), `competitor-tracking` (modified)

