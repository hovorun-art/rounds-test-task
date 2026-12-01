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
