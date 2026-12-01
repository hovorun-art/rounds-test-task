# Milestone 3: the system is ready to hand in

The design answers the production numbers, and a reviewer can run, configure and understand the
system from the README alone.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `production-capacity` | Make polling, the LLM cap and the history storage hold up for the production numbers, and settle what to do where they do not fit together; includes the due read and the list's last poll, which read the latest poll of every competitor over the whole snapshots table | `llm-change-summary` | planned |
| `readme` | The README the assignment asks for: running, the LLM option, the source URL, the main decisions and alternatives, what was left out, the AI tools used, and that the polling cycle stretches when the competitors do not fit the source rate (6000 at 4 per second: about 25 minutes) (a `docs/` branch, not a change) | `production-capacity` | planned |

## Open questions

- [ ] Polling 6,000 competitors every 15 minutes needs about 6.7 requests per second against a limit of 5: stretch the interval, or poll some competitors less often.
- [ ] How the 90-day history is stored at that volume (about 52 million polls).
