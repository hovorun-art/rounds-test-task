# UI: competitor-banners

Board: "2 · Competitor timeline" (`design/Timeline.dc.html`, from the Claude Design canvas), the "Current listing"
card only. Desktop only, 1280 wide.

## Visual check

- Design shot: design version `1796287272-fe58` (the one with the "Promo banners" row), local copy in
  `<git common dir>/design/` made with the sentinel project's design scripts (this project has none of its own):
  `node ~/Dev/sentinel/scripts/design/shot.mjs Timeline --out <folder>` → `visual/design-timeline.png`.
- App shots: the built web app (`vite build`) served with a temporary fake API whose current listing and banners
  mirror the board's (scratchpad only, not in the repo) → `visual/app-timeline-banners.png` (`acme-crm`, two
  banners) and `visual/app-timeline-no-banners.png` (`orbit-hr`, none). Times differ from the board's on purpose.

| Board · state | Design shot | App shot | Differences |
| --- | --- | --- | --- |
| Timeline · Current listing card with promo banners | `visual/design-timeline.png` (the card at the top: "Cyber Monday…" last seen Today, 14:16; "Black Friday…" Today, 06:16) | `visual/app-timeline-banners.png` | Matches: the "Promo banners" label with "last 24 h" under it, as the last row of the card's field list; one line per banner, newest first, the text then "last seen Today, HH:MM" in muted 12px text; the note, also 12px, "Banners change often, so they aren’t counted as changes." under the list. Not from this change, kept "as today": the page heading shows the id and "Back to competitors" where the design has "Acme CRM 2.0", a chevron "Competitors" link and "6 changes in the last 30 days". |
| Timeline · Current listing card with no banners in the last 24 hours | none: the board shows only the state with banners | `visual/app-timeline-no-banners.png` | The brief's "None" state, drawn in the same row: "None" in the muted value style, then the note. No design to compare against. |
