# UI: timeline-full-listing

Board: "2 · Competitor timeline" (`design/Timeline.dc.html`, from the Claude Design canvas). Desktop only, 1280 wide.

## Visual check

- Design shot: design version `1796250144-94a4`, local copy in `<git common dir>/design/` made with the sentinel
  project's design scripts (this project has none of its own):
  `node ~/Dev/sentinel/scripts/design/shot.mjs Timeline --out <folder>` → `visual/design-timeline.png`.
- App shot: the built web app (`vite build` + `vite preview`) against a temporary fake API whose polls mirror the
  board's (scratchpad only, not in the repo) → `visual/app-timeline.png`. Its data differ from the board's on
  purpose where the data model does (dates, counts, the code summaries).

| Board · state | Design shot | App shot | Differences |
| --- | --- | --- | --- |
| Timeline · change card with the whole listing (changed field marked, the others plain, description cut) | `visual/design-timeline.png` (Today 03:16, Nov 29 17:16, Nov 27 09:16) | `visual/app-timeline.png` (Dec 2 20:23, 14:23, 03:23) | Matches in fields, order, blue-dot labels and the cut description. Not from this change, kept "as today": no divider under the card heading, the heading (summary line) in regular weight where the design has 15px weight 500, a changed tagline shown as a word-level diff (the design strikes the whole old value, then the whole new one), the LLM-limit card's plain "Daily LLM limit reached" (the design has a boxed notice with an info icon and "The listing and its changes below are complete."), the summary source mark ("AI" before the text vs "AI summary"/"Rule" badges on the right), no arrow and no "+$10 · +20%" delta between the price pair, a changed description shown abridged with "…". Left out by the brief: the Promo banner row. |
| Timeline · unchanged run: card of the newest poll + "N earlier polls, same listing" | `visual/design-timeline.png` (Today 14:16 and the others) | `visual/app-timeline.png` (Dec 3 00:23 and the others) | Matches: the card with its time on the left, the "—" mark, title — tagline, price, cut description, "Summary not needed", the fold below with its range. Not from this change: the fold has no chevron; the time column shows one line ("Dec 3, 00:23") where the design shows two ("Today" / "14:16"), as every other row of the timeline does. Left out by the brief: "Promo banner: …" in the card's last line. |
| Timeline · change to not listed ("No listing fields") | `visual/design-timeline.png` (Nov 3 14:16) | `visual/app-timeline.png` (Dec 1 07:23) | Matches. Not from this change: no divider under the card heading, the heading (summary line) in regular weight where the design has 15px weight 500, no arrow between the status pair, no "Rule" badge. |
| Timeline · change back to listed (status + every field) | `visual/design-timeline.png` (Nov 5 08:16) | `visual/app-timeline.png` (Dec 1 12:23) | Matches: the status pair, then every field plain, the description cut. Not from this change: no divider under the card heading, the heading (summary line) in regular weight where the design has 15px weight 500, no arrow, no "Rule" badge. Left out by the brief: the Promo banner row. |
