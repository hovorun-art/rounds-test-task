# UI: timeline-full-listing

Board: "2 · Competitor timeline" (`design/Timeline.dc.html`, from the Claude Design canvas). Desktop only, 1280 wide.

## Visual check

The app shot is the built web app (`vite build` + `vite preview`) against a temporary fake API whose polls mirror the
board's (scratchpad only, not in the repo). The design shot was skipped by the user: the canvas needs a claude.ai
sign-in the browser did not have, so the comparison with the board is not done.

| Board · state | Design shot | App shot | Differences |
| --- | --- | --- | --- |
| Timeline · change card with the whole listing (changed field marked, the others plain, description cut) | skipped by the user | `visual/app-timeline.png` (cards at Dec 2, 20:15 / 14:15 / 03:15) | not compared |
| Timeline · unchanged run: card of the newest poll + "N earlier polls, same listing" | skipped by the user | `visual/app-timeline.png` (Dec 3, 00:15 and the others) | not compared |
| Timeline · change to not listed ("No listing fields") | skipped by the user | `visual/app-timeline.png` (Dec 1, 07:15) | not compared |
| Timeline · change back to listed (status + every field) | skipped by the user | `visual/app-timeline.png` (Dec 1, 12:15) | not compared |
