# Brief: snapshot-flat-fields

Kind: CRUD

## Product

Goal: `GET /api/competitors/:id/snapshots` answers the `Snapshot` shape the assignment asks for: flat
`title`, `tagline`, `price`, `description`, and a `summary` that is `null` only when no summary is available.

Behaviour:
- Each poll in the snapshots answer carries `title`, `tagline`, `price` and `description` at the top level,
  beside `listing`; `price` is the price text (e.g. `$29/mo`); all four are `null` on a failed or not-listed poll.
- The server builds every summary: a change code covers (`changes` set) gets English text from a server-side
  translation file, one sentence per kind, e.g. "Price changed from $39/mo to $29/mo. Tagline removed."
- A new `summarySource` (`LLM` or `CODE`, `null` when there is no summary) says who wrote `summary`.
- `summary` stays `null` only while pending, unusable, unavailable, at the cap, and on unchanged polls.
- `lastChange` in `GET /api/competitors` gets the same `summary` and `summarySource`.
- The web app shows `summary` as it comes, with the AI mark only when `summarySource` is `LLM`; it no longer
  writes the code lines itself, so they are English whatever the web app's language (accepted exception).

Not doing:
- No new storage for the code text: it is written when the answer is read.
- No other language than English on the server; no change to how changes are classified.
- No README: there is none yet, it is left for later.

## Database

Database: no change

## Data flow

Data flow: CRUD only

## Technical

New: a server translation file (`apps/server/src/locales/en.json`) with one sentence per change kind, read by
a small text writer in `infra/summary`; the `Snapshot` and `LastChange` contracts gain `summarySource`, and
`Snapshot` the four flat fields. The web's code-line formatting and its locale keys are removed.
Risks: the competitor list has no listings today, so `lastChange` reads the two listings of the change to
write the price sentence; one more query per list, bounded by the competitors on it.
Capabilities: `competitor-timeline` (modified), `competitor-tracking` (modified), `change-summary` (modified)

## To confirm
