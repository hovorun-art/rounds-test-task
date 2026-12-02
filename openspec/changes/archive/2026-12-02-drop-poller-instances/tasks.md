# Tasks

## 1. One poller at the source's rate

Owns: apps/server/src/app/server.config.ts, apps/server/src/app/server.config.test.ts, apps/server/src/app/polling/polling.module.ts, apps/server/src/infra/polling/polling-loop.impl.ts, apps/server/src/infra/polling/polling-loop.impl.test.ts, apps/server/src/domain/polling/polling-loop.ts, apps/server/src/domain/polling/polling-schedule.ts, apps/server/test/e2e/listing-polling.e2e.test.ts · Depends on: none · Done when: npm run check

- [x] 1.1 Remove from `server.config.test.ts` the POLL_INSTANCE_INDEX/POLL_INSTANCE_COUNT defaults, overrides and refusals and the "instance takes its share of the source rate" test
- [x] 1.2 Remove from `ServerConfigSchema` (`server.config.ts`) POLL_INSTANCE_INDEX, POLL_INSTANCE_COUNT, their refine and the derived POLL_REQUESTS_PER_SECOND
- [x] 1.3 Remove from `polling-loop.impl.test.ts` the `instanceIndex`/`instanceCount` params of `aLoop` and the block "splits the competitors between instances"
- [x] 1.4 Remove from `PollingLoopImpl` (`polling-loop.impl.ts`) the `instanceIndex`/`instanceCount` params, `isOwn` and its two uses; the `requestsPerSecond` comment names the source's rate
- [x] 1.5 `polling.module.ts`: drop the instance params; the limiter and the loop take `config.SOURCE_REQUESTS_PER_SECOND`
- [x] 1.6 Drop the "instance" wording in the comments of `domain/polling/polling-loop.ts` and `domain/polling/polling-schedule.ts`
- [x] 1.7 Test "Requests are spaced by the rate" (listing-polling.e2e.test.ts): the block "one of two instances" becomes a server with its own rate and partition days ahead, without POLL_INSTANCE_*; the split test is removed; at 4 requests a second the requests are at least 250 ms apart (a timer may fire 1 ms early)
- [x] 1.8 Test "A 429 pauses all polling" (polling-loop.impl.test.ts, existing "pauses the limiter for the Retry-After of a 429 and waits for a slot again"): kept as is, passes
- [x] 1.9 Test "A 429 retry is the same poll" and "Still rate limited at the deadline" (competitor-poll.impl.test.ts, existing, not edited: another change owns the file): pass unchanged
