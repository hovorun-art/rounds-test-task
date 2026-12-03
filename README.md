# CompetitorPulse

Tracks competitor product listings over time and explains in plain English what changed between two
consecutive polls. A NestJS server polls the listing source within its rate limit, stores every poll for 90
days, decides which polls changed something a product manager cares about, and has an LLM summarize those
changes under a daily call cap. A React app shows the competitors and each one's timeline.

**Live:** https://ddv2f78jfbzu.cloudfront.net (AWS, see [Cloud deploy](#cloud-deploy)).

## Run it locally

Needs Docker with Compose.

```bash
docker compose up --build
```

| Service | Address |
| --- | --- |
| Web app | http://localhost:8080 |
| API | http://localhost:3000/api (also proxied at http://localhost:8080/api) |
| Listing source (provided) | http://localhost:4002 |
| Mock LLM (provided) | http://localhost:4001/v1 |
| PostgreSQL | `localhost:54320`, user/password/db `competitor_pulse` |

The server applies the Prisma migrations itself before it starts listening, so the one command sets up the
database too. Add `acme-crm` in the web app and the first poll shows up within a second or two. To see
changes sooner, speed up the source's versions with its `/control/configure` endpoint (see
`apps/listing-source/README.md`).

Development outside Docker needs Node.js 26: `npm install`, then `npm run dev` (PostgreSQL, the source and the
mock LLM in Docker, the server and the Vite app in watch mode). Checks: `npm run check` (typecheck, lint,
unit tests), `npm run check:full` (plus integration tests on Testcontainers), `npm run test:e2e`.

## Configuration

Every setting is an environment variable of the server, read and validated with Zod at start. Compose takes
the ones below from the shell or from a `.env` file next to `compose.yaml`.

### A different data source

```bash
LISTING_SOURCE_BASE_URL=http://host.docker.internal:4002 docker compose up --build
```

The server reaches the source only over HTTP at this base URL (`GET {base}/listings/:id`); it never imports
its code or reads its data file. Inside Compose, `localhost` is the server's own container, so a source
running on your machine is `host.docker.internal`.

### The LLM

The default is the **provided mock LLM** (`apps/mock-llm`), so no key is needed to run or review the system.
It echoes its input instead of writing a real summary, and it can be made slow or failing through its
`/control` endpoints, which is how the timeouts, retries and "LLM unavailable" states were tested.

Any OpenAI Chat Completions endpoint works by configuration. I used **Google Gemini** through its
OpenAI-compatible endpoint for real summaries:

```bash
# .env
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=<your key>
LLM_MODEL=gemini-2.5-flash   # or another Gemini model your key can use
```

OpenAI (`https://api.openai.com/v1`), a local Ollama (`http://host.docker.internal:11434/v1`) or any other
compatible server are set the same way.

### Other settings (defaults)

| Variable | Default | What |
| --- | --- | --- |
| `POLL_INTERVAL_SECONDS` | `900` | How often each competitor is polled when the rate allows |
| `SOURCE_REQUESTS_PER_SECOND` | `5` | The source's global rate limit |
| `SOURCE_REQUEST_TIMEOUT_SECONDS` | `10` | A slower answer is a failed poll |
| `POLL_MAX_IN_FLIGHT` | `50` | Polls running at once |
| `PARTIAL_REMOVAL_POLLS` | `2` | Listed polls in a row lacking a field before it counts as removed |
| `HISTORY_RETENTION_DAYS` | `90` | How long polls are kept |
| `LLM_DAILY_CAP` | `2000` | LLM calls per UTC day |
| `LLM_CAP_MAX_AGE_HOURS` | `24` | How long a change waits at the cap before "daily limit reached" |
| `LLM_TIMEOUT_SECONDS` / `LLM_MAX_ATTEMPTS` | `15` / `3` | One call's timeout and the attempts per change |
| `LLM_CONCURRENCY` / `LLM_CALLS_PER_MINUTE` | `4` / `10` | Calls at once and their spacing |

The full list is in `apps/server/src/app/server.config.ts`.

## API

The contract the assignment asks for, plus what the views need. The shapes are the Zod schemas in
`packages/contracts`, shared by the server and the web app.

```
GET    /api/competitors                     -> [{ id, createdAt, lastPoll, lastChange }]
POST   /api/competitors      { "id" }       -> 201 { id, createdAt } | 400 bad id | 409 already tracked
DELETE /api/competitors/:id                 -> 204 | 404
GET    /api/competitors/:id/snapshots       -> [Snapshot], newest first; ?changed=true, ?before=<fetchedAt> for older pages
GET    /api/competitors/:id/current         -> the last listing, since when each field has its value, the last poll
GET    /api/competitors/:id/prices          -> the price at each change, for the chart
GET    /api/competitors/:id/banners         -> promo banners seen in the last 24 hours
GET    /api/health
```

A `Snapshot` nests the listing fields instead of putting them at the top level, because a poll can have no
listing at all:

```jsonc
{
  "fetchedAt": "2026-09-10T12:00:00Z",
  "outcome": "LISTED",               // LISTED | NOT_LISTED | FAILED
  "failure": null,                   // TIMEOUT | UNREACHABLE | ERROR_STATUS | UNREADABLE | RATE_LIMITED | INTERRUPTED
  "listing": { "title": "Acme CRM", "tagline": "...", "price": { "text": "$29/mo", "amount": 29, ... }, "description": "..." },
  "missing": [],                     // listing fields the source's answer lacked, e.g. ["TAGLINE"]
  "changed": true,
  "previous": { "outcome": "LISTED", "listing": { ... } },  // the listing it is compared with, on a changed poll
  "summary": "Price dropped from $39/mo to $29/mo.",       // the LLM's text, null otherwise
  "summaryStatus": "DONE",           // PENDING | DONE | UNUSABLE | UNAVAILABLE | CAP_REACHED, null when unchanged
  "changes": null                    // kinds of a change written by code, e.g. ["PRICE_CHANGED"]
}
```

`summaryStatus` is what tells the user why there is no summary: still pending, the LLM was unavailable, its
answer was unusable, or the daily cap was reached.

## Architecture

```
browser ──► web (nginx: static React build, /api proxy)
                │
                ▼
server (NestJS, one process)
  ├─ API controllers ──► services
  ├─ Dispatcher ──(5 req/s, 429 pause)──► listing source        (HTTP, configurable URL)
  │    └─ poll: normalize, compare, store the poll and its summary row in one transaction
  ├─ Summarizer ──(lease rows, daily cap, retries)──► LLM       (HTTP, OpenAI-compatible)
  └─ Partition job (at start and every UTC midnight)
                │
                ▼
PostgreSQL: competitors, snapshots (one partition per day), listing_states,
            change_summaries, llm_usage, banners
```

Every decision below is recorded with its reason, the alternative and who made it in
`openspec/changes/archive/*/decisions.md`.

## Technical decisions

- **A long-running server, not serverless.** The poller, the summarizer and the midnight job are timers in
  the server's own process, so the system needs no external scheduler, cron service or queue to run.
  *Instead of:* API routes on serverless (Next.js, Lambda) with an outside scheduler: more moving parts and a
  cold start per tick, for a workload that runs all the time.
- **A monolith, not microservices.** First for simplicity, and because the load has a hard ceiling: the
  source allows 5 requests a second in total, and the LLM 2,000 calls a day, so no part of the system has
  to scale apart from the others. One process with one database means no network calls between parts, no
  contracts to version between services and one thing to deploy and watch.
  The features share one database, so they are coupled through it, and that is the trade I took: in
  return, work that spans features is one transaction and one query. A poll and its summary row are
  written together or not at all; the summarizer takes its work with one query that joins the summaries,
  the polls and the competitors; adding or removing a competitor is decided by the database. Every step is
  idempotent and consistent with plain transactions and conditional writes, where separate services would
  need sagas, an outbox and compensating actions to get the same guarantees.
  The cost besides the coupling: the whole system is one failure domain (a crash stops the API and the
  polling together). All state is in PostgreSQL, so a restart loses nothing: a poll cut by a crash is
  finished as failed by the sweep, and a summary call is picked up again when its lease ends.
  Inside, `apps/server` is split by feature (competitor, polling, snapshot, summary, llm, quota) and by
  layer: `domain/` holds only interfaces, `infra/` their implementations (Prisma repositories, HTTP
  clients), `app/` the controllers and the wiring; ESLint (`eslint-plugin-boundaries`) fails the build on a
  wrong import. Features call each other only through interfaces with plain data, so parts can move out
  without a rewrite. The snapshots (polling and the history) and the summaries could live apart even now:
  the summarizer only reads its queue and calls the LLM. The one thing to replace then is the transaction
  that writes a poll and its summary row together, with an outbox or an event from the poll.
- **Time, randomness and sleeping are injected ports** (`Clock`, `Random`, `Sleeper` in `packages/kernel`).
  Unit tests run the retry policy, the cap's midnight reset and the rate spacing on a fake clock with no
  real waiting, and `capacity:check` runs the real server on a sped-up clock to cross a UTC midnight in
  minutes.
- **PostgreSQL with Prisma Migrate.** Relational data with keys, transactions, `SKIP LOCKED` and native
  partitioning covers every need here: the history, the queue and the cap counter. Migrations are generated
  from `schema.prisma` and applied by the server itself before it listens, so `docker compose up` is the one
  setup command. What Prisma cannot express (the day partitions, partial indexes) is added to a migration by
  hand and kept in `prisma/beyond-schema.sql`, which a test compares with the migrated database.
  Why Prisma: types generated from one schema, a mature migration tool, and a tool I know well. The cost
  showed up here: the day partitions, `SKIP LOCKED`, `FOR SHARE` and partial indexes are raw SQL inside
  their adapters and hand-finished migrations. Drizzle, closer to SQL, would cover more of it without raw
  SQL, though the partitions would be by hand there too.
  *Instead of:* a separate migrate container (one more service to order).
- **Migrations are not yet safe for existing data, on purpose.** There is no production data, so a schema
  change was free to assume what was simplest: `summary_pairs` makes new summary columns required and runs
  only on an empty database (the deployed one was reset for it, see `docs/deploy.md`). The partitioning
  migration is the exception: it copies every poll into the new table. Once real data exists, every
  migration would be written backward-compatible and in steps (add a column, backfill it on the fly, then
  make it required or drop the old one), each step with a test that migrates a database holding the
  previous schema's data.
- **Business rules live in the server, not the database.** No `CHECK` constraints or triggers; formats are
  checked once at the edge by Zod, state rules in the services. Two reasons. Each rule is written and
  tested once, in code, not repeated in SQL, and the migrations stay generated by Prisma, which cannot
  express a `CHECK`. And changing a rule is a code change, not a migration that re-checks a constraint
  over tens of millions of rows. The cost: the database trusts its writers, so only the server writes to it;
  a manual SQL fix or a second service writing directly could store what the server would refuse.
  Concurrent writes are still decided by the database, without locks in code: the primary key for a double
  add, a conditional update ("only if deleted", "only if still polling") whose row count decides the
  answer, never a read before the write.
- **Soft delete is the only delete in code.** Every model has `deletedAt`, and a Prisma client extension
  adds "not deleted" to every read and turns `delete` into setting it, so no code path can destroy data by
  mistake, through the API or a bug; removing a competitor and adding it again continues its history.
  The cost: deleted rows stay in their tables and unique keys, and every query carries the filter. Old
  data is still removed for good, but only in one place: the midnight job drops whole expired days.
- **The database is the queue.** A changed poll and its `change_summaries` row are written in one
  transaction, and the summarizer leases due rows with `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP
  LOCKED)`. A crash frees the row by itself when the lease ends, and two processes never take the same row.
  *Instead of:* BullMQ, Kafka or another queue: at a few thousand summaries a day they are overhead, a second
  copy of the state the table already holds and one more service to run. Where that infrastructure already
  exists it would be worth using; for this job a work queue with delayed retries (BullMQ, SQS) fits better
  than Kafka, which is a log without per-message retries or leases.
- **Locks and shared state in PostgreSQL and in memory, no Redis.** What has to hold across processes (two
  run side by side during a deploy) is in PostgreSQL: the daily LLM cap is one counter row reserved by a
  conditional upsert, a summary is taken with a row lease, the midnight partition job runs under an advisory
  lock, and a poll row is inserted holding its competitor row `FOR SHARE`, so a removal at the same moment is
  never missed. The schedule and the request rate are in memory, per process.
  The LLM cap counter is the one piece I would put in Redis in production, or as soon as Redis is in the
  stack anyway: a key per UTC day with `INCR` and an expiry is the natural tool for a shared counter, and it
  takes a database write off every call. For a system this size, adding Redis only for it is not worth one
  more service. The trade: today the reservation is given back in the same transaction that records a
  failed attempt; with Redis the give-back is a separate `DECR`, and a crash between the two would count
  one failed call against the cap.
- **A change is decided once, when the poll is stored.** The poll records the pair "listing before → listing
  after" and its kind, so the list and the timeline only read it. *Instead of:* classifying at read time
  from the history: it cost about 60 seconds for the list at 6,000 competitors.
- **Shared Zod contracts** (`packages/contracts`) for every request and response, used by the server to
  validate and by the web app for its types; the types are inferred, never written twice. In one
  repository with one language, a schema is both the validation and the type, with no generation step, and
  the API stays plain REST as the assignment asks. *Instead of:* OpenAPI with a generated client (a build
  step for clients that all live in this repository), tRPC (would replace the REST contract). There is no
  OpenAPI document because no outside client needs one yet; when one does, it can be generated from the
  same Zod schemas (Zod 4 exports JSON Schema), so nothing is lost by starting with Zod. Config is a Zod
  schema too, so a wrong setting stops the server at
  start with its name instead of failing later.
- **A provider-agnostic LLM client on plain `fetch`.** One POST in the OpenAI Chat Completions shape, with a
  timeout; any compatible provider works by URL, key and model. *Instead of:* the `openai` SDK, a dependency
  for one call.
- **Code-written summaries are rendered by the web app.** The server stores the kind and the values
  (`PRICE_CHANGED`, from and to), the web app turns them into text from its locale files. Text shown to
  users lives only in translation files, and the API's `summary` holds only LLM text.
- **The web app is a static build behind nginx**, which also proxies `/api`: one origin, no CORS, and the
  same container runs locally and in the cloud. TanStack Query for server state, react-router for the two
  views, i18next for text, plain CSS.
- **No build step for the server.** It runs TypeScript through `tsx`, with the workspace packages read as
  source; the image builds in about 30 seconds.
- **Tests at four levels, written first.** Unit tests with fakes of the ports; integration tests on a real
  PostgreSQL (Testcontainers) for the repositories, the partition job and the raw SQL; e2e tests of the API
  against the Compose stack; Playwright for the web app. `capacity:check` measures the production volume
  instead of estimating it.

## Product decisions

### What counts as a change

- Only **title, tagline, description and price** matter. Everything else in the answer (request ids, render
  times, viewer counts, cache fields) is ignored.
- Text is compared after normalizing: HTML entities decoded (the source sends `&amp;` and `&` for the same
  text), whitespace collapsed, trimmed. Prices are parsed into amount, currency and period, so `$39/mo` equals
  `$39.00 per month`; a free price is 0. A price the parser cannot read is compared as text.
- Being **delisted** (a `404`) and **coming back** are changes. A **failed** poll is never a change and is
  skipped by the comparison; a competitor's first poll is never a change.
- **A partial answer is not a change.** About 3% of answers leave a field out, empty or `null`. Such a poll
  keeps that field from the last listed poll and is marked with what it lacked (`missing`); only when the
  field is lacking in 2 listed polls in a row (configurable) does it count as removed. A real removal shows
  one poll late, but the timeline names that poll as lacking the field, so nothing is hidden.
  *Considered:* treating every missing field as removed (the first version: each glitch was two false
  changes and up to two LLM calls), and retrying the request (costs the rate budget).
- **Promo banners are not changes.** The source rotates a few banners on almost every answer, so a banner as
  a listing field would make nearly every poll "changed". Banners are kept as a competitor-level record
  (text, last seen) and shown on the timeline as "Promo banners · last 24 h", never compared, summarized or
  sent to the LLM.
- **An unknown id is accepted.** The source answers `404` both for an id it does not know and for a
  competitor that is delisted for a while, and it is often slow or rate-limited, so checking on add would
  refuse valid ids. An unknown id is tracked and its timeline shows "not listed". The cost, accepted: a
  mistyped id stays tracked until the user removes it, and spends one poll per cycle (1 of 6,000 in the
  rate budget). Removing a competitor keeps its history; adding it again continues it.

### Polling and the rate limit

- One dispatcher in the server starts the **most overdue** competitor at every free slot of the rate (5 a
  second by default), up to 50 polls in flight, and sleeps until the next one is due. The schedule is held
  in memory and refreshed from the database every minute, so there is no database round-trip per request.
- A `429` pauses all polling for its `Retry-After`. A request that hangs is cut by the timeout and stored as a
  failed poll, so one competitor never holds up the rest.
- A poll row is written when the request starts and finished when the answer is stored; a poll left
  unfinished by a crash is swept and finished as failed ("interrupted"), so it is never silently lost.
- *Considered:* a token-bucket library (spacing requests evenly is enough for one global limit), an external
  scheduler or cron (the server is a long-running process and runs its own timers), several instances
  splitting the competitors (built, then removed: one instance keeps up with the source's whole rate).

### Storing the history

- Every poll is a row in `snapshots`: listed, not listed, or failed with its reason. A poll row holds no text;
  it points at a `listing_states` row, one per distinct normalized listing of a competitor, with the raw
  answer that first produced it. The raw answer changes on every request, so storing it per poll would cost
  20-25 GB in 90 days for noise.
- **One row per poll, insert only**, unchanged polls included: 432,000 rows a day. *Considered:* run-length
  storage, where a poll with the same result updates the last row (`lastSeenAt`, `count`) instead of adding
  one, leaving only as many rows as changes and failures. Not taken for now: every poll would become an
  update of one hot row (a new row version and vacuum in Postgres), a run crosses day boundaries so
  dropping a whole day no longer works, the timeline would lose the time of each poll in a run, and the
  write needs the row before it. A poll row holds no text, and `capacity:check` shows the volume holds, so
  run-length is the next step only if storage becomes the problem.
- `snapshots` is **partitioned by UTC day**. At start and each UTC midnight the server creates the days up to
  7 ahead and drops days older than 90 days, with their summaries and the listing states only they used.
  Dropping a partition removes a day of polls instantly, with no long delete and no table bloat. Every
  history read is bounded by the poll time, so it touches only the days it needs.
- *Considered:* a nightly batched delete (slow and bloats the table at 430 thousand rows a day), monthly
  partitions (moving days between them needs detach/attach, which the summary foreign key blocks),
  pg_partman or an outside cron (one more thing to deploy).

### The LLM and its daily cap

- **Code writes what it can.** A price change, a delisting or return, a first listing and a removed field are
  written by the web app from its locale files, with no LLM call. Only a changed title, tagline or
  description goes to the LLM, one call per changed poll with every changed field together. A change whose
  before/after pair already has a summary for that competitor (an A/B test flipping back and forth) reuses
  it, with no call.
- **A poll is never lost to the LLM.** The poll and its summary row are written in one transaction; the
  summary row is the queue. A separate summarizer loop leases due rows (`FOR UPDATE SKIP LOCKED`), calls the
  LLM with a timeout and retries with a growing pause. Until it is done the timeline says "Summary pending".
- **What the user sees:** the field-by-field diff always, plus the summary or why there is none: LLM
  unavailable (3 failed attempts), answer unusable (empty, over 300 characters or cut off), or daily limit
  reached. A `429` from the LLM never spends an attempt; three in a row pause the calls for an hour.
- **The cap** is a per-day counter row reserved by one conditional upsert before each call, so it holds even
  with two server processes during a deploy. Failed calls give their reservation back. Over the cap, changes
  wait oldest first for the next UTC day; one older than 24 hours gives up with "daily LLM limit reached".
  Oldest first is the fair order: every change gets its chance at a summary within 24 hours, where newest
  first would leave the older changes of a busy day without text for good. The cost: on a day over the cap a
  fresh change waits behind older ones, up to a day (its field diff shows at once). This is the place with
  the most room to do better, for example by ranking changes by what a product manager cares about most.
- The listing text is passed to the model as quoted data, the answer is checked, and it is shown as plain
  text, so a listing cannot inject markup or steer the UI.
- *Considered:* sending every change to the LLM (spends the cap on what code says exactly), batching several
  competitors per call (one failure loses many summaries), a call log counted per check and used as a cache
  (grows with every call; repeated inputs are already code-written or reused), a broker or pg-boss (a second
  copy of state the table already holds).

### The production numbers do not fit

- **Polling:** 6,000 competitors every 15 minutes is 6.7 requests a second against a limit of 5. All
  competitors stretch equally: each is polled about every **20 minutes** (72 times a day), most overdue
  first. *Considered:* polling quiet competitors hourly so the active ones keep 15 minutes. It was planned,
  then dropped: a quiet competitor would be up to an hour behind exactly when it does change. Which way is
  right depends on how often real listings change and how fresh users need them, which cannot be judged by
  eye: it is a call to make with the users after running on real data, and the dispatcher can take either.
- **The LLM cap:** at one change per competitor a day that is 6,000 changes against 2,000 calls. Code-written
  summaries (prices, delistings, removals) and reused pairs take a large share without a call; the rest wait
  for the next day's cap and give up after 24 hours with a clear reason, so the queue cannot grow without
  end. *Considered:* pacing the cap per hour so late changes are not starved. Whether this or any other
  optimization is worth it depends on live data: how often the cap is actually reached, and by how much.
  Code that shares the cap differently only moves the loss from some changes to others; the real question
  is whether losing summaries for some changes is acceptable, or the business would rather pay for a
  higher cap.
- **Storage:** 432,000 polls a day, about 39 million rows for 90 days. Measured, not estimated:
  `npm run capacity:check` seeds 91 days of generated history for 6,000 competitors, runs the server for 15
  minutes against a fake source at full rate across a UTC midnight, and reports the polling evenness, the
  rate used, the day dropped, the LLM cap reset, the table sizes and the query plans of the main reads.

### The web app

Two views, as asked: the competitor list (add, remove, the last poll, "changed in the last 24 hours" with
the last change's time and summary, a "Changed in 24h" filter) and the timeline (a current listing card with
its banners, a price chart, every poll newest first with the full listing, changed fields shown before and
after, unchanged runs folded, failed and not-listed polls with their reason, "Changes only"). All text comes
from `locales/`. It follows a design I drew for it, desktop only.

## Left out on purpose

- **Auth**: one internal user, as the assignment says.
- **Several server instances**: the schedule and rate limiter are per process. The cross-process parts that
  matter during a deploy (the LLM cap, the summary leases, the partition job's lock) are safe; sharing the
  rate across instances would need Redis.
- **Reading unparseable prices with the LLM**: there is a port for it whose only adapter is "not implemented";
  such a price stays as text.
- **Ideas with their trade-offs** in `docs/roadmap/backlog.md`: the previous summary as context, a word-level
  diff in the prompt, an LLM answer cache, more indexes for very long histories.
- **Rewriting old polls** when the rules changed (partial answers): their false changes leave with the 90-day
  retention.
- **Mobile layout**, and banners on the competitor list.

## Cloud deploy

The whole Compose stack runs on one AWS EC2 `t4g.small` (eu-central-1) behind CloudFront for HTTPS, with
PostgreSQL on a Docker volume on the host. Terraform in `infra/aws/` creates it; `npm run deploy` builds the
arm64 images, pushes them to ECR and starts the stack over SSM (no SSH, port 80 open only to CloudFront).
Details, costs and teardown: [`docs/deploy.md`](docs/deploy.md).

## Project layout

```
apps/server/          NestJS backend: domain, infra and app layers per feature; prisma/ schema and migrations
apps/web/             React + Vite, TanStack Query, i18next
apps/listing-source/  provided, unchanged
apps/mock-llm/        provided, unchanged
packages/contracts    Zod schemas shared by the server and the web app
packages/kernel       framework-free ports (Clock, Sleeper, ...) and errors
packages/service-kit  bootstrap, config, logging, health, error mapping
tools/capacity        capacity:check and its fake source
infra/aws             Terraform for the cloud deploy
```

Tests: Vitest unit tests, integration tests on a real PostgreSQL (Testcontainers), API e2e tests against the
real stack, Playwright for the web app, MSW for the web app's unit tests.

## AI tools

Built with **Claude Code** (Anthropic's Opus models), driven by a spec-first flow of my own in `.claude/`:
skills for each step (explore, propose, apply, finish), [OpenSpec](https://github.com/Fission-AI/OpenSpec)
for the specs, review subagents (a brief reviewer, a test-case reviewer, a change verifier) and hooks that
guard git and the main branch. Every change starts as a one-page brief I approve; its decisions, with what
was considered instead and who decided, are in `openspec/changes/archive/*/decisions.md`.

**One place I changed what the AI proposed:** for the LLM cap, it proposed a log table of every call, with
the cap counted over the day's rows and the same rows used as an answer cache. I replaced it with a single
counter row per day, reserved by one conditional upsert before each call: a count over a log grows with
the cap and runs on every check, the counter keeps the cap correct across processes, and the cache would
almost never hit because repeated inputs are already written by code.
