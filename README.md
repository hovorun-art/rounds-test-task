# CompetitorPulse

Tracks competitor product listings over time and explains in plain English what changed between two
consecutive polls. A NestJS server polls the listing source within its rate limit, keeps every poll for 90
days, decides which polls changed something a product manager cares about, and has an LLM summarize those
changes under a daily call cap. A React app shows the competitors and each one's timeline.

**Live:** https://ddv2f78jfbzu.cloudfront.net (AWS, see [Cloud deploy](#cloud-deploy)).

## Run it locally

```bash
docker compose up --build
```

The web app is at http://localhost:8080, the API at http://localhost:3000/api; the provided listing source
runs on `:4002`, the mock LLM on `:4001`, PostgreSQL on `:54320`. The server applies the Prisma migrations
before it starts, so this one command sets up the database too.

Without Docker (Node.js 26): `npm install && npm run dev`. Checks: `npm run check` (types, lint, unit),
`npm run check:full` (plus integration), `npm run test:e2e`.

## Configuration

Every setting is an environment variable, validated with Zod at start; Compose reads them from the shell or a
`.env` next to `compose.yaml`. The full list with defaults is in
[`apps/server/src/app/server.config.ts`](apps/server/src/app/server.config.ts).

**Another data source:** `LISTING_SOURCE_BASE_URL=http://host.docker.internal:4002 docker compose up --build`.
The server reaches the source only over HTTP (`GET {base}/listings/:id`).

**The LLM:** the default is the provided mock LLM, so no key is needed; it can be made slow or failing, which
is how the timeouts, retries and "LLM unavailable" states were tested. Any OpenAI Chat Completions endpoint
works through `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`; I used Google Gemini through its
OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`).

## API

```
GET    /api/competitors                -> [{ id, createdAt, lastPoll, lastChange }]
POST   /api/competitors   { "id" }     -> 201 | 400 bad id | 409 already tracked
DELETE /api/competitors/:id            -> 204 | 404
GET    /api/competitors/:id/snapshots  -> [Snapshot], newest first (?changed=true, ?before=<fetchedAt>)
GET    /api/competitors/:id/current    -> the last listing and since when each field has its value
GET    /api/competitors/:id/prices     -> the price at each change, for the chart
GET    /api/competitors/:id/banners    -> promo banners seen in the last 24 hours
```

A `Snapshot` has `fetchedAt`, `outcome` (`LISTED`, `NOT_LISTED`, `FAILED` with a `failure` reason), the
`listing` (nested, since a poll may have none), `missing` (fields the answer lacked), `changed`, `previous`
(the listing it was compared with), `summary` and `summaryStatus`: `PENDING`, `DONE`, `UNUSABLE`,
`UNAVAILABLE` or `CAP_REACHED`, which tells the user why there is no summary. The schemas are in
`packages/contracts`.

## Architecture

```
browser ──► web (nginx: static React build, /api proxy)
                │
                ▼
server (NestJS, one process)
  ├─ API controllers ──► services
  ├─ Dispatcher ──(5 req/s, 429 pause)──► listing source
  │    └─ poll: normalize, compare, store the poll and its summary row in one transaction
  ├─ Summarizer ──(lease rows, daily cap, retries)──► LLM (OpenAI-compatible)
  └─ Partition job (at start and every UTC midnight)
                │
                ▼
PostgreSQL: competitors, snapshots (one partition per day), listing_states,
            change_summaries, llm_usage, banners
```

Every decision, with its reason and the alternative, is recorded in
`openspec/changes/archive/*/decisions.md`.

## Technical decisions

- **A long-running server, not serverless.** Polling, summaries and the midnight job are timers in the
  server's own process: no external scheduler or cron. *Instead of:* serverless functions with an outside
  scheduler, more moving parts for a workload that runs all the time.
- **A monolith, not microservices.** For simplicity, and because the load has a hard ceiling (5 requests a
  second to the source, 2,000 LLM calls a day), so nothing needs to scale apart. The trade I took: the
  features share one database and are coupled through it, and in return work across features is one
  transaction and one query. A poll and its summary row are written together or not at all; every step is
  idempotent through plain transactions and conditional writes, where services would need sagas and an
  outbox. The cost besides coupling is one failure domain, but all state is in PostgreSQL, so a restart
  loses nothing. Inside, the server is split by feature and by layer (`domain/` interfaces, `infra/`
  implementations, `app/` controllers; ESLint enforces it), and features talk only through interfaces.
  Snapshots and summaries could become separate services even now; the shared transaction would then become
  an outbox or an event.
- **PostgreSQL with Prisma.** Keys, transactions, `SKIP LOCKED` and native partitioning cover the history,
  the queue and the cap. Prisma for types generated from one schema and a mature migration tool I know
  well; the cost is raw SQL for what it cannot express (partitions, `SKIP LOCKED`, `FOR SHARE`, partial
  indexes), kept in `prisma/beyond-schema.sql` and checked by a test. Drizzle would need less raw SQL.
- **Migrations are not yet safe for existing data, on purpose.** There is no production data, so
  `summary_pairs` runs only on an empty database. With real data, every migration would be
  backward-compatible and done in steps (add, backfill, then require or drop), each tested on a database
  holding the previous schema's data.
- **Rules in the server, not the database.** No `CHECK` constraints or triggers: each rule is written and
  tested once in code, migrations stay generated, and changing a rule does not re-check tens of millions of
  rows. The cost: only the server may write to the database. Concurrent writes are still decided by the
  database (primary keys, conditional updates), never by a read before the write.
- **Soft delete is the only delete in code**, so no bug or API call can destroy data, and a re-added
  competitor keeps its history. The cost: deleted rows stay in tables and unique keys, and every query
  carries the filter. Data leaves for good only when the midnight job drops an expired day.
- **The database is the queue.** The summarizer leases due `change_summaries` rows with `FOR UPDATE SKIP
  LOCKED`; a crash frees a row when its lease ends. *Instead of:* BullMQ, SQS or Kafka: at a few thousand
  summaries a day, one more service and a second copy of the state; worth it where that infrastructure
  already exists.
- **No Redis.** What must hold across processes (two run during a deploy) is in PostgreSQL: the LLM cap as
  one counter row reserved by a conditional upsert, row leases, an advisory lock for the partition job. With
  Redis in the stack, the cap counter would move there (`INCR` per day); adding Redis only for it is not
  worth a service.
- **A change is decided once, when the poll is stored**, as the pair "listing before → after", so reads
  never recompute it. Classifying at read time cost about 60 seconds for the list at 6,000 competitors.
- **Shared Zod contracts** (`packages/contracts`): one schema is both the validation and the type, with no
  generation step, and the API stays plain REST. An OpenAPI document can be generated from the same schemas
  when an outside client needs one.
- **Small choices:** time, randomness and sleeping are injected ports, so tests run on a fake clock; the LLM
  client is plain `fetch` (one POST, no SDK); code-written summaries are rendered by the web app from its
  locale files; the web app is a static build behind nginx (one origin, no CORS); the server runs through
  `tsx` with no build step.
- **Tests first, at four levels:** unit tests with fakes, integration tests on a real PostgreSQL
  (Testcontainers), API e2e tests against the Compose stack, Playwright for the web app.

## Product decisions

### What counts as a change

- Only **title, tagline, description and price**, compared after normalizing (HTML entities, whitespace;
  prices parsed, so `$39/mo` equals `$39.00 per month`). Everything else in the answer is ignored.
- **Delisting and coming back** are changes; a failed poll and a competitor's first poll never are.
- **A partial answer is not a change.** About 3% of answers lack a field. The poll keeps it from the last
  listed poll and marks it `missing`; only after 2 such polls in a row does the field count as removed. A
  real removal shows one poll late, named on the timeline. *Considered:* treating a lacking field as removed
  (each glitch made two false changes and LLM calls), retrying the request (costs rate budget).
- **Promo banners are not changes.** The source rotates them on almost every answer. They are kept per
  competitor (text, last seen) and shown as "Promo banners · last 24 h", never compared or summarized.
- **An unknown id is accepted.** The source answers `404` both for an unknown id and for a competitor
  delisted for a while, so checking on add would refuse valid ids. The accepted cost: a mistyped id spends 1
  of 6,000 polls until removed.

### Polling and the rate limit

A dispatcher starts the most overdue competitor at every free slot of the rate, up to 50 in flight, from a
schedule held in memory. A `429` pauses all polling for its `Retry-After`; a hanging request is cut by a
timeout and stored as a failed poll; a poll cut by a crash is finished as failed by a sweep, so nothing is
lost silently.

### Storing the history

- **One row per poll, insert only.** A row holds no text: it points at `listing_states`, one row per
  distinct listing, since the raw answer differs on every request (20-25 GB of noise in 90 days otherwise).
  *Considered:* run-length rows (update the last row while nothing changes): far fewer rows, but a hot row
  updated every poll, runs crossing day boundaries, and no time per poll on the timeline. The next step only
  if storage becomes the problem.
- **Partitioned by UTC day.** Each midnight the server drops days older than 90, instantly and without
  bloat, and every read is bounded to the days it needs. *Considered:* a nightly batched delete (slow,
  bloats), monthly partitions (blocked by the summary foreign key), pg_partman (one more thing to deploy).

### The LLM and its daily cap

- **Code writes what it can:** a price change, a delisting or return, a removed field. Only a changed title,
  tagline or description goes to the LLM, one call per changed poll. A pair already summarized (an A/B test
  flipping back) reuses its text.
- **A poll is never lost to the LLM.** Calls run apart from polling, with a timeout and retries. The user
  always sees the field diff, plus the summary or why there is none: pending, LLM unavailable, unusable
  answer, or daily limit reached. A `429` from the LLM never spends an attempt.
- **Over the cap, changes wait oldest first** for the next UTC day and give up after 24 hours. Oldest first
  is fair, every change gets its chance; the cost is that a fresh change can wait up to a day. This is the
  place with the most room to improve, e.g. ranking changes by what matters most.
- The listing text goes to the model as quoted data and the answer is shown as plain text.

### The production numbers do not fit

- **Polling:** 6,000 every 15 minutes needs 6.7 requests a second against 5. All competitors stretch
  equally, to about **every 20 minutes**. *Considered:* polling quiet competitors hourly so active ones keep
  15 minutes. Which is right depends on how often real listings change and how fresh users need them; that
  is a call to make with users after running on real data.
- **The LLM cap:** at one change per competitor a day, 6,000 changes against 2,000 calls. Code-written and
  reused summaries take a large share; the rest wait and give up with a clear reason. Any further
  optimization depends on live data: how often the cap is reached. Sharing it differently only moves the
  loss; the real question is whether losing some summaries is acceptable or a higher cap is worth paying
  for.
- **Storage:** about 39 million polls in 90 days. Measured, not estimated: `npm run capacity:check` seeds 91
  days of history for 6,000 competitors, runs the server against a fake source at full rate across a UTC
  midnight, and reports the polling evenness, the day dropped, the cap reset, table sizes and query plans.

## Left out on purpose

- **Auth**: one internal user, as the assignment says.
- **Several server instances**: the schedule and rate limit are per process.
- **Reading unparseable prices with the LLM**: a port exists, such a price stays as text.
- **Rewriting old polls** after the partial-answer rule: their false changes leave with the retention.
- **Mobile layout.** More ideas with their trade-offs are in `docs/roadmap/backlog.md`.

## Cloud deploy

The whole Compose stack runs on one AWS EC2 `t4g.small` behind CloudFront for HTTPS, PostgreSQL on a volume on
the host. Terraform in `infra/aws/`; `npm run deploy` builds arm64 images, pushes them to ECR and starts the
stack over SSM (no SSH). Details, costs and teardown: [`docs/deploy.md`](docs/deploy.md).

## AI tools

Built with **Claude Code** (Anthropic's Opus models), driven by a spec-first flow of my own in `.claude/`:
skills for each step, [OpenSpec](https://github.com/Fission-AI/OpenSpec) for the specs, review subagents and
hooks that guard git. Every change starts as a one-page brief I approve.

Where I changed what the AI proposed:

- **The summary queue.** It had the summarizer search `snapshots` for changed polls without a summary. I made
  the poll write its summary row in its own transaction: no scan of a table of tens of millions of rows, and
  no change half-written.
- **The polling loop.** Its first poller took a batch every second and waited for the whole batch plus a
  second, so it never used the full rate. I caught that; it became the dispatcher that starts the most
  overdue competitor at every free slot.
- **The LLM cap.** It proposed a log of every call, counted for the cap and reused as a cache. I replaced it
  with one counter row per day: the count does not grow with the calls, and the cache would almost never hit.
