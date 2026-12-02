# Tasks

## 1. Whole listing on the timeline cards

Owns: apps/web/src/features/timeline/{timeline-entries.ts,timeline-entries.test.ts,timeline-item.tsx,competitor-timeline-page.test.tsx}, apps/web/src/locales/en.json, apps/web/src/styles.css · Depends on: none · Done when: npm run check

- [ ] 1.1 Test "A change shows the whole listing" (competitor-timeline-page.test.tsx)
- [ ] 1.2 Test "Unchanged description is cut" (competitor-timeline-page.test.tsx)
- [ ] 1.3 Test "A change to not listed" (competitor-timeline-page.test.tsx)
- [ ] 1.4 Test "A change back to listed" (competitor-timeline-page.test.tsx)
- [ ] 1.5 ChangeCard in timeline-item.tsx lists every field of the listing (changed ones marked, the rest plain, an unchanged description cut to two lines with "Show full description" / "Show less"), the status pair, and the no-listing line for a not-listed poll; field list built in timeline-entries.ts; texts in en.json, look in styles.css as in design/Timeline.dc.html
- [ ] 1.6 Test "Unchanged polls show the newest listing" (competitor-timeline-page.test.tsx)
- [ ] 1.7 Test "Unchanged polls are folded" (competitor-timeline-page.test.tsx), rewritten for "N earlier polls, same listing" below the card
- [ ] 1.8 Test "A single unchanged poll has no fold" (competitor-timeline-page.test.tsx)
- [ ] 1.9 Run in timeline-item.tsx: a listed run shows its newest poll as a no-change card with its time on the left and folds the rest into "N earlier polls, same listing"; not-listed runs unchanged; texts in en.json, look in styles.css
- [ ] 1.10 Keep the existing tests of the unchanged scenarios green: "Header with the current price and its chart", "Polls newest first with times", "A change shows before and after", "A failed poll shows its reason", "Not-listed polls", "Changes only", "Older polls", "Timeline states" (competitor-timeline-page.test.tsx), "Current listing card", "Current listing when not listed", "Current listing when the last poll failed" (current-listing-card.test.tsx), "An LLM summary line", "A code summary line", "A pending summary line", "Why there is no summary" (summary-line.test.tsx)
