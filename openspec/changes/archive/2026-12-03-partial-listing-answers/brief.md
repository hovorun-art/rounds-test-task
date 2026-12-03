# Brief: partial-listing-answers

Kind: flow

## Product

Goal: an answer of the source with a listing field missing, empty or `null` (about 3% of answers) is no longer
a change by itself, so the timeline, the "changed in 24h" mark and the LLM cap see only real changes.

Behaviour:
- A listed poll whose answer lacks a field takes that field's value from the last listed poll before it; when the
  rest of the answer is the same, the poll is not changed.
- When the rest of such an answer did change (a new price, say), the poll is changed with the kept field merged in,
  and only the real change is summarized.
- A field lacking in 2 listed polls in a row (configurable) counts as removed: from that poll on the listing has no
  such field, and the poll is changed when the kept value was there.
- The timeline shows on a poll which fields its answer lacked, and for each the value kept from the poll before or
  that it is empty; a removal shows as today, on the changed poll. Unchanged polls still fold by listing, and an
  unfolded run shows each poll's lacking fields.
- A competitor's first listed poll, with nothing before it to keep from, has the lacking field empty, as today.

Not doing:
- No retry of a partial answer within the poll: it costs a request under the 5 a second.
- No rewrite of the polls stored before this change; their false changes leave with the retention.
- No `promoBanner`: the source rotates a few banners on every answer, a competitor-level entity with its own flow
  (backlog, and a decision in the README).

## Database

```prisma
model Snapshot {
  // ...every field as today, plus:
  /// The listing fields the source's answer lacked (missing, empty or null). Empty unless the poll is listed.
  missing      ListingField[] @default([])
}

enum ListingField {
  TITLE
  TAGLINE
  DESCRIPTION
  PRICE
}
```
- `missing` is empty unless `outcome` is `LISTED`: kept by the server, as the project has no CHECK constraints.
- A field in `missing` was kept when the poll's listing has a value for it, and is empty when not (removed now,
  already empty before, or the first poll).
- A listing state made from a partial answer keeps in `raw` the answer as it came; `missing` and the listing before
  say how its fields were filled.

Migration: adds the column with `[]` to the existing polls, where it means "not recorded", not "whole": their
false changes stay unmarked, and a run of lacking polls starts after the deploy. Nothing is rewritten or lost.

## Data flow

### The poller stores a listed answer that lacks a field

```mermaid
flowchart LR
  src["listing source"] -- "1. listing with tagline lacking" --> p(("Fill or drop each lacking field by its run"))
  snaps[("snapshots")] -- "2. poll before; last listed polls, what they lacked" --> p
  states[("listing_states")] -- "3. listing of the last listed poll" --> p
  p -- "4. mark the filled or dropped listing used, or add it" --> states
  p -- "5. finish the poll (stateId, changed, missing)" --> snaps
  p -- "6. summary by code or waiting, only when changed (+row)" --> sums[("change_summaries")]
```
A field is filled from the last listed poll until it lacks in 2 listed polls in a row, then dropped.
As today: the listing state is marked or added before the transaction; the poll's finish and its summary
are one transaction.

States: `snapshots.status` and `change_summaries.status` are as today.
Lost: which fields of a filled listing state came from the poll before, once the poll that made it expires: its
`raw` is the partial answer (user's choice), so reprocessing `raw` alone would read those fields as empty. The raw
answer of a poll whose listing is already stored is not kept, as today; what it lacked is in `missing`.

## Technical

New: `missing` on the `Snapshot` contract (`["TAGLINE"]`, empty when the answer was whole); the setting
`PARTIAL_REMOVAL_POLLS` (2). The poll reads the poll before it first, then stores its listing (they ran in
parallel), since the filled listing depends on it.
Risks: a field the competitor really removed shows one poll (about 20 minutes) late; that poll is named on the
timeline as lacking the field, so nothing is hidden.
Capabilities: `listing-polling` (modified), `competitor-timeline` (modified).

## To confirm
