# Brief: timeline-full-listing

Kind: CRUD

## Product

Goal: every card on the timeline shows the whole listing at that poll, not only the changed fields, so a reader sees what the listing looked like without opening other polls.

Behaviour:
- A change card lists every field (Title, Tagline, Price, Description); the changed ones are marked with a blue dot and show before and after as today, the others show their value as plain text.
- The description, when it is not changed, is cut to two lines with "Show full description" / "Show less".
- A change to or from not listed shows the Status before and after; when the poll itself is not listed, the card says it has no listing fields because the source returned 404.
- A run of unchanged listed polls shows its newest poll as a card ("No change since previous poll", the title and tagline, the price, the description cut to two lines, "Summary not needed"), with its time on the left.
- Below that card, the rest of the run folds into "N earlier polls, same listing" with their time range, which opens to list each poll's time.
- Runs of not-listed polls, failed polls, "Changes only", "Load older polls", the summary line and the timeline states stay as they are.

Not doing:
- The promo banner (the field and the "only the promo banner changed" row): it is not stored.
- The 360px boards: desktop only, as before.
- Any change to the API, the contracts or the server.

## Database

Database: no change

## Data flow

Data flow: CRUD only

## Technical

New: nothing; the cards are built from `listing` and `previous` that every poll already carries. The updated board is kept in `design/Timeline.dc.html` of this change.
Capabilities: `competitor-timeline` (modified)

## To confirm
