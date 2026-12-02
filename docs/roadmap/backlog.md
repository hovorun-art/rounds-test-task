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
