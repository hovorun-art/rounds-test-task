# Spec Delta

## MODIFIED Requirements

### Requirement: List tracked competitors
`GET /api/competitors` SHALL answer `200` with every competitor tracked now as `[{ "id", "createdAt", "lastPoll", "lastChange" }]`, sorted by id, and without the removed ones; `lastPoll` is `{ "fetchedAt", "outcome", "failure" }` of its newest finished poll, or `null` when it has none; `lastChange` is `{ "fetchedAt", "summary", "summaryStatus", "changes" }` of its newest changed poll, or `null` when it has none.

#### Scenario: List sorted by id
- **WHEN** `orbit-hr`, `acme-crm` and `north-analytics` are tracked
- **THEN** the list is `acme-crm`, `north-analytics`, `orbit-hr` in that order

#### Scenario: Removed competitors are not listed
- **WHEN** `acme-crm` and `ferry-pay` were added and `ferry-pay` was removed
- **THEN** the list holds only `acme-crm`

#### Scenario: Empty list
- **WHEN** no competitor is tracked
- **THEN** the answer is `200` with `[]`

#### Scenario: The last poll of each competitor
- **WHEN** `acme-crm` was polled twice, the newer poll failed with reason `TIMEOUT`, and `orbit-hr` was never polled
- **THEN** `acme-crm` has `lastPoll` with the newer `fetchedAt`, `outcome` `FAILED` and `failure` `TIMEOUT`, and `orbit-hr` has `lastPoll` `null`

#### Scenario: The last change of each competitor
- **WHEN** `acme-crm` changed its tagline twice, the newer change with an LLM summary, and `orbit-hr` never changed
- **THEN** `acme-crm` has `lastChange` with the newer change's `fetchedAt`, `summaryStatus` `DONE` and its summary, and `orbit-hr` has `lastChange` `null`

### Requirement: Competitor list view
The web app SHALL open on the competitor list view, matching the layout and look of the "1 · Competitor list" and "1 · List states" boards in `design/` (desktop only, with the 24-hour parts), with a form to add an id, each tracked id linking to its timeline with its tracked-since date, its last poll and a remove button, and a message when no competitor is tracked.

#### Scenario: Shows tracked competitors
- **WHEN** the user opens the web app and competitors are tracked
- **THEN** the page shows the app name and each tracked id with a remove button, sorted by id

#### Scenario: Shows the empty state
- **WHEN** the user opens the web app and no competitor is tracked
- **THEN** the page says that no competitor is tracked yet

#### Scenario: User adds a competitor
- **WHEN** the user types an id into the form and submits it
- **THEN** the id appears in the list and the form is emptied

#### Scenario: User sees why an add failed
- **WHEN** the user submits an id that is tracked now or is invalid
- **THEN** the page shows a message saying why, and the list is unchanged

#### Scenario: User removes a competitor
- **WHEN** the user presses the remove button of a tracked id
- **THEN** the id disappears from the list

#### Scenario: An id opens its timeline
- **WHEN** the user clicks a tracked id
- **THEN** the timeline view of that id opens at its own address

#### Scenario: Shows the last poll
- **WHEN** one competitor's last poll got a listing, one failed with reason `TIMEOUT`, one got `404`, and one has no polls
- **THEN** their rows show OK with the time since, failed with a text for that reason, not found, and no polls yet

#### Scenario: Shows the list loading and failing
- **WHEN** the list is loading or fails to load
- **THEN** the page shows the loading or the load error state from the list states board, with a way to try again

#### Scenario: Marks a change in the last 24 hours
- **WHEN** `acme-crm` changed 3 hours ago and `orbit-hr` last changed 2 days ago
- **THEN** the row of `acme-crm` is marked changed with the time and summary line of that change, and the row of `orbit-hr` is not marked

#### Scenario: Changed in 24h filter
- **WHEN** the user picks "Changed in 24h"
- **THEN** only the competitors with a change in the last 24 hours are shown
