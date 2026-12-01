# Milestone 2: a user reads in plain English what changed

Each change that matters gets a short LLM summary on the timeline, or a clear reason why there is
none, and the competitor list shows which competitors changed in the last 24 hours.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `llm-change-summary` | Summarize each change that matters with the LLM (the provided mock by default, any OpenAI-compatible endpoint by configuration) without ever losing a poll, under a daily call cap, with the reason shown when no summary is available, and mark the competitors that changed in the last 24 hours | `listing-polling` | planned |

## Open questions

- [ ] What the user sees when the LLM is slow, fails, returns something unusable, or the daily cap is reached.
- [ ] Whether one call may also cover several competitors (fewer calls, but one failure loses several summaries).
- [ ] Whether summaries skipped for the cap are written later or stay without one.

## Agreed direction (2026-12-01, with the user)

- Code, not the LLM, writes the text for a price change, a status change (delisted, back), a rename, and a text that went back to a recent earlier value (an A/B flip).
- Only a new tagline or description goes to the LLM, one call per snapshot for all its changed text fields.
- Without a summary (cap reached, LLM failed or unusable) the timeline still shows the field diff (before and after) and the reason.
- One LLM call may answer several questions at once in a JSON response (the summary, an unclear price) to stay under the cap; an unusable JSON answer is a reason shown on the timeline, never a lost poll.
- LLM answers are cached by a hash of their input, so the same change or price string never costs a second call.
