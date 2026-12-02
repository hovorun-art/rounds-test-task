# Backlog: ideas for later

Not a milestone: none of these is the next step unless picked. Each one lists what it gives and what it costs.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `llm-price-fallback` | Read a price the strict parser cannot read with the LLM, behind the `PriceParserFallback` port | `llm-change-summary` | planned |
| `prompt-word-diff` | Send a word-level diff of long fields instead of the changed span | `llm-change-summary` | planned |
| `summary-context` | Give the model the previous summary of the competitor as context | `llm-change-summary` | planned |
| `llm-answer-cache` | Reuse an earlier answer for the same input | `llm-change-summary` | planned |

## Trade-offs

- `llm-price-fallback`: structured prices for the chart from any format; costs calls under the cap, a queue of its own (one reading per distinct text, retries) and an LLM answer format with a price field; a price read for a text that was unread before changes the listing hash, so the first poll after it would show as a change.
- `prompt-word-diff`: fewer tokens when a long field changes in several places; costs a dependency (jsdiff) and the model sees fragments, not the whole text, so it may misread the change.
- `summary-context`: more consistent wording ("dropped again"); a competitor's changes must then be summarized strictly in order, an LLM outage blocks the whole competitor, one bad summary leaks into the next, and every call costs more tokens.
- `llm-answer-cache`: saves calls when the same input repeats; such repeats are rare because A/B flips are written by code, and the cache needs storage and retention.

## Open questions
