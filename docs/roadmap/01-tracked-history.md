# Milestone 1: a user tracks competitors and sees each one's polled history

A user adds or removes a competitor by id and sees every poll of it on a timeline, newest first,
with the polls that changed something that matters marked.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `foundation` | Monorepo, tooling, shared packages, a server with health and a database with migrations, and `docker compose up` running the server, the web app, the listing source and the mock LLM | — | planned |
| `competitor-tracking` | Add, list and remove tracked competitors through the API and the competitor list view | `foundation` | planned |
| `listing-polling` | Poll every tracked competitor on a configurable interval within the source's rate limit, keep every poll (failed ones included), decide which polls changed something that matters, and show them on the competitor timeline view | `competitor-tracking` | planned |

## Open questions

- [ ] What happens when a user adds an id the source does not know (reject, or track and wait for it).
- [ ] What counts as a change that matters (which fields, how formats are compared, how partial listings and delisting are treated).
- [ ] The queue between polling and post-processing: a table in PostgreSQL (`FOR UPDATE SKIP LOCKED`, written in the snapshot's transaction) or a separate broker.
- [ ] How much the raw `JSONB` costs at 52 million polls in 90 days, and whether identical raw payloads are stored once by hash.
- [ ] A field missing, empty or `null` in an answer: `listing-polling` counts it as removed, so the source's partial answers (about 3%) show as a change and its return; revisit (e.g. removed only after several polls in a row).
- [ ] What to do with fields beyond title, tagline, price and description (e.g. `promoBanner`, which changes on almost every poll): ignore, or track as a separate signal once it is stable over several polls.

## Agreed direction (2026-12-01, with the user)

- Every poll is stored, failed and `404` ones included, with its reason; only the comparison skips them.
- The source is a black box: decisions come from the data it returns, never from its code.
- Text is normalized (whitespace, HTML entities) before it is compared. A missing, empty or `null` field counts as removed for now (revised in `listing-polling`; see the open question above).
- The price is stored structured (amount, currency, period) for charts over time. A strict parser accepts a price only when it finds exactly one amount, one currency and one period; anything else goes to the LLM as a fallback, cached by the raw string so one new format costs one call.
- Each distinct normalized listing is stored once with the raw response that first produced it, as `JSONB` beside the parsed columns, so a better parser can reprocess history later (revised in `listing-polling`: a raw answer per poll is only noise).
- Polling and storing are separated from the post-processing (LLM summaries, LLM price fallback), as two queues would be: a poll is stored first, the post-processing picks it up apart from the poll.
