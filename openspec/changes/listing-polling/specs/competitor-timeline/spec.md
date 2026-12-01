# Spec Delta

## Purpose

Shows one competitor's polls newest first, through the API and the timeline view, with the changes marked, each change before and after, and why a poll has no listing.

## ADDED Requirements

### Requirement: List the polls of a competitor
`GET /api/competitors/:id/snapshots` SHALL answer `200` with the finished polls of a tracked competitor, newest first, one page at a time with older pages through `before` (a finish time), each as `{ "id", "fetchedAt", "outcome", "changed", "listing", "failure", "previous" }`, and `404` with code `NOT_FOUND` for an id not tracked now.

#### Scenario: Polls newest first
- **WHEN** `acme-crm` has three finished polls
- **THEN** the answer lists them newest `fetchedAt` first, each with `fetchedAt` as an ISO 8601 UTC time

#### Scenario: A listed poll carries its listing
- **WHEN** a poll of `acme-crm` got a listing
- **THEN** it has `outcome` `LISTED` and `listing` with `title`, `tagline`, `description` and `price` (`text`, `amount`, `currency`, `period`), each `null` when absent

#### Scenario: A failed poll carries its reason
- **WHEN** a poll of `acme-crm` failed by timeout
- **THEN** it has `outcome` `FAILED`, `failure` `TIMEOUT`, `listing` `null` and `changed` `false`

#### Scenario: A not-listed poll
- **WHEN** a poll of `acme-crm` got `404`
- **THEN** it has `outcome` `NOT_LISTED`, `listing` `null` and `failure` `null`

#### Scenario: A poll in progress is not listed
- **WHEN** a poll of `acme-crm` is still waiting for the source
- **THEN** the answer does not hold it

#### Scenario: A changed poll carries what was before
- **WHEN** a poll of `acme-crm` changed its price from `$49/mo` to `$59/mo`
- **THEN** its `previous` holds the outcome and listing of the last listed or not-listed poll before it, with price text `$49/mo`

#### Scenario: Older pages
- **WHEN** `acme-crm` has more polls than one page and the client sends `before` set to the `fetchedAt` of the last poll on the page
- **THEN** the answer holds the next older polls, none of the first page

#### Scenario: Only changed polls
- **WHEN** the client sends `changed=true`
- **THEN** the answer holds only the changed polls, newest first

#### Scenario: Timeline of an id not tracked
- **WHEN** a client asks for the polls of an id never added, or removed
- **THEN** the answer is `404` with code `NOT_FOUND`

#### Scenario: History comes back with the id
- **WHEN** `acme-crm` was polled, removed and added again
- **THEN** its polls from before the removal are listed

#### Scenario: Invalid query is refused
- **WHEN** `before` is not an ISO 8601 time or `changed` is neither `true` nor `false`
- **THEN** the answer is `400` with code `VALIDATION_FAILED`

### Requirement: Price history of a competitor
`GET /api/competitors/:id/prices` SHALL answer `200` with the price of a tracked competitor at its first listed or not-listed poll and at every later poll where its price or listed state changed, oldest first, each as `{ "fetchedAt", "price" }` with `price` `null` when not listed, and `404` with code `NOT_FOUND` for an id not tracked now.

#### Scenario: Price points at each change
- **WHEN** `acme-crm` was first polled at `$39/mo`, then several unchanged polls, then `$49/mo`, then not listed
- **THEN** the answer holds three points, oldest first: `$39/mo`, `$49/mo`, and `null`

#### Scenario: Prices of an id not tracked
- **WHEN** a client asks for the prices of an id not tracked now
- **THEN** the answer is `404` with code `NOT_FOUND`

### Requirement: Competitor timeline view
The web app SHALL show a competitor's timeline at its own address, matching the layout and look of the "2 · Competitor timeline" and "2 · Timeline states" boards in `design/` (desktop only), without the summary line, the 24-hour parts and the promo banner row.

#### Scenario: Header with the current price and its chart
- **WHEN** the user opens the timeline of `acme-crm`
- **THEN** the page shows the id, a link back to the list, the time tracked since, the last poll, the current price and a chart of its price history

#### Scenario: Polls newest first with times
- **WHEN** the timeline of `acme-crm` has polls
- **THEN** they are shown newest first, each with its time in the viewer's local time

#### Scenario: Unchanged polls are folded
- **WHEN** several unchanged listed polls follow each other
- **THEN** they are shown as one row "N polls, no change" with their time range, which opens to list each poll's time

#### Scenario: A change shows before and after
- **WHEN** a poll changed the tagline and the price
- **THEN** it is shown marked as changed with each changed field before and after, removed and added words of a text marked

#### Scenario: A failed poll shows its reason
- **WHEN** a poll failed with reason `RATE_LIMITED`
- **THEN** it is shown as a failed poll with a text that explains that reason

#### Scenario: Not-listed polls
- **WHEN** a poll got `404`
- **THEN** it is shown as not found, and a run of them is folded into one row

#### Scenario: Changes only
- **WHEN** the user picks "Changes only"
- **THEN** only the changed polls are shown

#### Scenario: Older polls
- **WHEN** the user presses "Load older polls"
- **THEN** the next older polls are added below

#### Scenario: Timeline states
- **WHEN** the timeline is loading, has no polls yet, fails to load, or the id is not tracked
- **THEN** the page shows the matching state from the timeline states board
