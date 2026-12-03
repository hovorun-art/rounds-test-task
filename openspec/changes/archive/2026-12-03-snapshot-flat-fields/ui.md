# UI: snapshot-flat-fields

Boards: "2 · Competitor timeline" (`design/Timeline.dc.html`), the summary line of the change cards, and
"1 · Competitor list" (`design/Main.dc.html`), the last-change cell. Desktop only, 1280 wide. The change alters
only what the summary line says, not its layout: the line shows the `summary` the server sends, with the AI mark
only when `summarySource` is `LLM`.

## Visual check

- Design shots: design version `1796287272-fe58`, local copy in `<git common dir>/design/`, taken with the
  sentinel project's design script run from this worktree (this project has none of its own):
  `node ~/Dev/sentinel/scripts/design/shot.mjs Timeline --out <folder>` → `visual/design-timeline.png`, and
  `... Main --out <folder>` → `visual/design-list.png`.
- App shots: the built web app (`vite build`) served with a temporary fake API (scratchpad only, not in the repo)
  whose polls hold a pending change, a code change ($49/mo → $59/mo, `CODE`), an LLM change and a change at the
  cap, and whose list holds an LLM, a code and a pending last change → `visual/app-timeline.png`,
  `visual/app-list.png`. Times differ from the board's on purpose.

| Board · state | Design shot | App shot | Differences |
| --- | --- | --- | --- |
| Timeline · change card with a code summary | `visual/design-timeline.png` ("Price went up from $49 to $59 / month" with a "Rule" chip) | `visual/app-timeline.png` (Dec 3, 10:57) | Wording by the brief: the server's English sentence with the price texts, "Price changed from $49/mo to $59/mo.", where the design writes the amounts. Not from this change, kept as today: the line is plain text above the fields where the design has a bold heading with a "Rule" chip on the right. |
| Timeline · change card with an LLM summary | `visual/design-timeline.png` (Nov 29, "AI summary" chip on the right) | `visual/app-timeline.png` (Dec 3, 09:57) | Matches in content: the LLM text with the AI mark. Not from this change, kept as today: the AI mark sits before the text where the design puts an "AI summary" chip on the right of a bold heading. |
| Timeline · change card with no summary (pending, at the cap) | `visual/design-timeline.png` (Nov 14, "No summary: daily LLM limit reached…" banner) | `visual/app-timeline.png` (Dec 3, 11:47 "Summary pending"; 08:57 "Daily LLM limit reached") | Unchanged by this change: the muted reason line, where the design has a boxed note with an icon. |
| List · last-change cell with a code summary | `visual/design-list.png` (Bolt Analytics: "Price went down from $120 to $99 / month") | `visual/app-list.png` (bolt-analytics) | Wording by the brief: "Price changed from $120/mo to $99/mo." from the server. Not from this change, kept as today: the column order, the "Changed · 2h ago" mark drawn as green text where the design has a blue pill, and the summary under the mark instead of under the name. |
| List · last-change cell with an LLM summary | `visual/design-list.png` (Acme CRM 2.0) | `visual/app-list.png` (acme-crm) | The LLM text with the AI mark; the design shows no AI mark in the list. Not from this change: same layout differences as the row above. |
| List · last-change cell with a pending summary | none: the board shows no pending state | `visual/app-list.png` (pipewise) | "Summary pending" in the muted style, as before this change. No design to compare against. |
