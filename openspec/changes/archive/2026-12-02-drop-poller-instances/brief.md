# Brief: drop-poller-instances

Kind: CRUD

## Product

Goal: one server polls every tracked competitor at the source's full rate; the unused split of the competitors
between server instances goes (one instance keeps up with 6000 competitors at the source's rate).

Behaviour:
- The server polls every tracked competitor, whatever it is configured with.
- Requests to the source are spaced by `SOURCE_REQUESTS_PER_SECOND` itself, no longer divided by an instance count.
- `POLL_INSTANCE_INDEX` and `POLL_INSTANCE_COUNT` are gone: no longer read, documented or tested.

Not doing:
- No change to the in-memory schedule, the rate limiter, the stuck-poll sweep, the summarizer or its concurrency.
- The guards against two processes during a deploy stay: the partition job's advisory lock, the LLM daily budget,
  the summary leases.
- `infra/polling/competitor-poll.impl.ts`, `infra/summary/` and `infra/snapshot/` are not touched (the change
  summary-by-two-snapshots rewrites them in another worktree).

## Database

Database: no change

## Data flow

Data flow: CRUD only

## Technical

New: nothing; code is removed: the two config keys, the derived `POLL_REQUESTS_PER_SECOND`, the loop's
`instanceIndex`/`instanceCount` params and its `isOwn` hash check, their unit tests, and the "instance" wording in
the polling ports' comments.
Risks: the e2e block "one of two instances" also holds two tests not about the split (the request spacing and the
partition days ahead); they stay, on a server started with its own rate and `PARTITION_DAYS_AHEAD`, the spacing test
now expecting 1/4 s at 4 requests a second.
Capabilities: `listing-polling` (modified: the rate requirement reworded to the server's rate, the requirement
"Split competitors between instances" removed)

## To confirm
