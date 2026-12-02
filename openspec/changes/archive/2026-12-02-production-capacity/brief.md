# Brief: production-capacity

Kind: flow

## Product

Goal: poll 6,000 competitors as evenly and as often as the source's 5 requests a second allow, keep
exactly 90 days of polls in daily partitions, and show it by measurement.

Behaviour:
- Every competitor is polled at the configured interval when the rate allows; when it does not, all
  stretch equally (6,000 at 5 a second: about every 20 minutes, 72 polls a day each).
- A dispatcher starts the most overdue competitor at every free slot of the rate (never polled ones
  first) without waiting for the polls in flight, up to a configured number in flight; with nobody
  due it sleeps until the next one is.
- The schedule lives in memory: loaded at start and refreshed (with the stuck-poll sweep) every
  configured period; an add or remove on the same server updates it at once; a removed competitor is
  never polled, as a poll starts only while its competitor is tracked.
- Several instances split the work by configured index and count: each polls the ids that hash to
  its index with the rate divided by the count; a `429` pauses only that instance.
- The server logs, each configured period, the requests used of the budget, the cycle it reaches and
  the most overdue competitor.
- Polls live in one partition per UTC day, about 39 million rows for the 90 days kept; at start and
  each UTC midnight the server makes every missing day up to 7 ahead and drops every day older than
  the retention (90 days) with its summaries; a run that fails is retried after a growing pause, up
  to a configured number of attempts, and logged each time.
- `npm run capacity:check` fills an empty database with 91 days of generated history, then runs the
  server for 15 minutes against a fake source of 6,000 competitors from just before a UTC midnight,
  and reports the polling evenness, the budget, the day dropped, the LLM cap reset, the table sizes
  and the plans and times of the main reads.

Not doing:
- A budget shared between instances (Redis when it is needed); hourly pacing of the LLM cap.

## Database

```prisma
model Snapshot {
  id           BigInt         @default(autoincrement())
  competitorId String         @map("competitor_id")
  competitor   Competitor     @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  status       PollStatus
  fetchedAt    DateTime?      @map("fetched_at")
  outcome      PollOutcome?
  failure      FailureReason?
  stateId      Int?           @map("state_id")
  state        ListingState?  @relation(fields: [stateId], references: [id], onDelete: Restrict)
  changed      Boolean?
  summary      ChangeSummary?
  createdAt    DateTime       @default(now()) @map("created_at")
  updatedAt    DateTime       @updatedAt @map("updated_at")
  deletedAt    DateTime?      @map("deleted_at")

  @@id([id, createdAt])
  @@index([stateId])
  // other indexes as before
  @@map("snapshots")
}

model ChangeSummary {
  id                Int            @id @default(autoincrement())
  snapshotId        BigInt         @map("snapshot_id")
  snapshotCreatedAt DateTime       @map("snapshot_created_at")
  snapshot          Snapshot       @relation(fields: [snapshotId, snapshotCreatedAt], references: [id, createdAt], onDelete: Restrict)
  source            SummarySource?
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
```
- `snapshots` is `PARTITION BY RANGE (created_at)`, one partition per UTC day, `snapshots_YYYY_MM_DD`,
  made 7 days ahead; rows never move between partitions.
- `snapshotCreatedAt` copies the poll's start on purpose (a foreign key to a partitioned table must
  hold the partition key); the poll writes it with the summary and it never changes.
- `id` alone is unique through its sequence; Postgres needs the partition key in the primary key.
- One poll in progress per competitor is kept by the dispatcher in memory: a partial unique index
  cannot span partitions keyed by `created_at`.
- `backend.md` gets one exception outside the partitions: a poll row is inserted with raw SQL only
  while its competitor is tracked, holding that competitor row for the insert. And these, for the
  partitions only: the Prisma migration finished by hand
  (`--create-only`); a partitions adapter that runs partition DDL and deletes an expired day's
  summaries, polls and unused listing states with raw SQL under an advisory lock; `created_at` as the partition clock.

Migration (one transaction, before the loops start): `snapshots` is rebuilt partitioned, with a
partition for every day that has polls and the next 7; every row is copied with its `id`, the
sequence continued, `snapshot_created_at` filled from the poll, the keys and indexes rebuilt. No row
is lost.

## Data flow

### The dispatcher refreshes its schedule

```mermaid
flowchart LR
  d["Dispatcher"] -- "at start, then every period" --> p(("Refresh the schedule"))
  c[("competitors")] -- "tracked ids of its share" --> p
  s[("snapshots")] -- "last poll start of each, recent days only" --> p
  p -- "1. finish polls stuck past the deadline (status, failure)" --> s
```

### The dispatcher starts the most overdue poll

```mermaid
flowchart LR
  d["Dispatcher"] -- "a free slot of the rate" --> p(("Start the most overdue poll"))
  c[("competitors")] -- "still tracked, held while starting" --> p
  p -- "1. a poll in progress (+snapshots row)" --> s[("snapshots")]
```

### A poll finishes

```mermaid
flowchart LR
  src["Listing source"] -- "the answer" --> p(("Finish the poll"))
  ls[("listing_states")]
  p -- "1. find or create the listing's state (+row when new)" --> ls
  s[("snapshots")]
  p -- "2. outcome, state, changed (snapshots row)" --> s
  cs[("change_summaries")]
  p -- "3. a summary with the poll's start, when changed (+row)" --> cs
```
As today, in one transaction; `snapshot_created_at` and finding a state again when step 1's state was
deleted under it are new.

### The server keeps the daily partitions

```mermaid
flowchart LR
  job["Partition job, at start and each UTC midnight"] -- "now, retention" --> p(("Make days, expire days"))
  s[("snapshots")] -- "existing day partitions" --> p
  p -- "1. make every missing day up to 7 ahead (+partitions)" --> s
  cs[("change_summaries")]
  p -- "2. delete each expired day's summaries (-rows)" --> cs
  p -- "3. detach and drop each expired day (-partition)" --> s
  ls[("listing_states")]
  p -- "4. delete states older than the retention no kept poll uses (-rows)" --> ls
```
Steps 2 and 3 are one transaction per expired day, so `snapshots` is locked only for the detach;
step 4 runs after, in batches, by an index on the poll's state. Each run is under a lock only one server process holds. A summary deleted
while the summarizer holds it only makes the summarizer's last update change nothing. A poll that
finishes on a state deleted under it finds or creates the state again and finishes; a state a poll
starts using again before the delete makes that batch fail, and the run is retried after its pause.

### A developer measures an empty database at production volume

```mermaid
flowchart LR
  dev["Developer"] -- "database URL, API URL, scale" --> p(("Seed, run and measure"))
  c[("competitors")]
  p -- "1. 6,000 competitors (+rows)" --> c
  ls[("listing_states")]
  p -- "2. each generated listing once (+rows)" --> ls
  s[("snapshots")]
  p -- "3. 91 days of polls, ids from their sequence (+partitions, rows)" --> s
  cs[("change_summaries")]
  p -- "4. a done summary per changed poll (+rows)" --> cs
```
It refuses a database that has any competitor row, removed ones included, and starts the server only after the seed,
pointed at a fake source (in `tools/capacity`) that answers from the same generator with changes,
noise, price formats, failures, delistings and the rate limit. The database is reset by hand after.

States: no new status field.

Lost:
- Every poll of a day older than the retention, with its summaries, a removed competitor's still
  waiting one included: the assignment asks for 90 days.
- With it the history reads lose what was older: "since" starts at the oldest kept poll, an expired
  last change shows none, a text that comes back after expiring goes to the LLM as new.
- Listing states older than the retention that no kept poll uses (also those no poll ever used, left
  by a failed finish), raw answers included: nothing kept reads them, and a text that comes back gets
  a new state.

## Technical

New: the dispatcher with the in-memory schedule, rate and shares; a `SnapshotPartitions` port with a
Postgres adapter run at start and each UTC midnight; every history read bounded by `created_at`:
recent days for the schedule, the retention for the list and the reads of "the poll before" (change
mark, previous, since, first price), so they stay correct after any gap; newest first with a limit,
they stop at the first days that answer (the timeline keeps its `fetchedAt` order and cursor, with
`created_at` below the cursor added); a configurable clock start and speed,
off by default, shared by the server and the fake source; the `tools/capacity` workspace.

Risks:
- A read without a `created_at` bound probes all 90 partitions: `capacity:check` prints the plans of
  the main reads to catch it.
- Making and dropping a partition takes a short lock on `snapshots`: done with a lock timeout, and a
  failed run is retried after a growing pause; 7 days made ahead keep inserts safe meanwhile.
- An instance that dies leaves its share unpolled until it is back; two given the same index poll the
  same competitors: the shares are static config.

Capabilities: `listing-polling` (modified: dispatcher, rate budget, shares, retention),
`competitor-timeline` (modified: the history starts at the oldest kept day), `change-summary`
(modified: summaries go with their day, earlier values come from kept polls).

## To confirm

Nothing open.
