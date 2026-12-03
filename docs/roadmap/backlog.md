# Backlog: ideas for later

Not a stage of the roadmap: outside the direct priority and the flow, picked only when the user names one.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `listing-state-columns` | Read listing states without the raw source payload, which the snapshot reads never use | | planned |
| `changed-polls-index` | Give the page of changed polls an index of its own, so it does not scan the unchanged polls of a long history | | planned |
| `parallel-snapshot-reads` | Run the independent database reads of the current listing, the price history and a poll in parallel instead of one after another | | planned |
| `bounded-current-read` | Read only the newest run of each field for the current listing, not every change in the history | | planned |
| `due-time-polling` | Let the poller sleep until the next competitor is due instead of reading every competitor each second, once thousands are tracked | | planned |
| `llm-price-fallback` | Read a price the strict parser cannot read with the LLM (the normalizer keeps such a price as text today) | `llm-change-summary` | planned |
| `prompt-word-diff` | Send a word-level diff of long fields instead of the changed span | `llm-change-summary` | planned |
| `summary-context` | Give the model the previous summary of the competitor as context | `llm-change-summary` | planned |
| `llm-answer-cache` | Reuse an earlier answer for the same input | `llm-change-summary` | planned |
| `competitor-banners` | Keep the promo banners each competitor rotates on its listing as a set of its own, and show when a new banner appears or one leaves the rotation | `partial-listing-answers` | planned |

## Trade-offs

- `llm-price-fallback`: structured prices for the chart from any format; costs calls under the cap, a queue of its own (one reading per distinct text, retries) and an LLM answer format with a price field; a price read for a text that was unread before changes the listing hash, so the first poll after it would show as a change.
- `prompt-word-diff`: fewer tokens when a long field changes in several places; costs a dependency (jsdiff) and the model sees fragments, not the whole text, so it may misread the change.
- `summary-context`: more consistent wording ("dropped again"); a competitor's changes must then be summarized strictly in order, an LLM outage blocks the whole competitor, one bad summary leaks into the next, and every call costs more tokens.
- `llm-answer-cache`: saves calls when the same input repeats; such repeats are rare because A/B flips are written by code, and the cache needs storage and retention.
- `competitor-banners`: shows a competitor's campaigns; the source rotates about five banners (one of them none) on every answer, so a change is a banner new to the rotation, not the banner of one answer; costs a table of banners, a rule for when one has left the rotation, and its own place on the timeline.
