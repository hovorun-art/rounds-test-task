# Milestone 2: a user reads in plain English what changed

Each change that matters gets a short LLM summary on the timeline, or a clear reason why there is
none, and the competitor list shows which competitors changed in the last 24 hours.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `llm-change-summary` | Summarize each change that matters with the LLM (the provided mock by default, any OpenAI-compatible endpoint by configuration) without ever losing a poll, under a daily call cap, with the reason shown when no summary is available, and mark the competitors that changed in the last 24 hours | `listing-polling` | planned |

## Open questions

- [ ] What the user sees when the LLM is slow, fails, returns something unusable, or the daily cap is reached.
- [ ] Whether summaries skipped for the cap are written later or stay without one.
