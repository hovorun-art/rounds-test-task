# competitor-tracking Specification

## Purpose
Lets a user keep the list of competitors the system tracks: add an id, list the tracked ids and stop tracking one, through the API and the competitor list view.

## Requirements

### Requirement: Add a competitor
The server SHALL start tracking the id sent in `POST /api/competitors` with body `{"id"}` and answer `201` with the tracked competitor `{ "id", "createdAt" }`, without asking the listing source whether it knows the id.

#### Scenario: Add a new id
- **WHEN** a client sends `POST /api/competitors` with `{"id":"acme-crm"}` and the id was never tracked
- **THEN** the answer is `201` with `id` `acme-crm` and `createdAt` as an ISO 8601 UTC time, and `GET /api/competitors` lists `acme-crm`

#### Scenario: Add an id the source does not know
- **WHEN** a client adds an id the listing source does not know, while the listing source cannot be reached
- **THEN** the answer is `201` and the id is listed

#### Scenario: Add an id tracked now
- **WHEN** a client adds an id that is tracked now
- **THEN** the answer is `409` with code `CONFLICT`, and the id is listed once with its earlier `createdAt`

#### Scenario: Two adds of one id at once
- **WHEN** two clients add the same new id at the same time
- **THEN** one answer is `201`, the other is `409` with code `CONFLICT`, and the id is listed once

### Requirement: Competitor id format
The server SHALL strip surrounding spaces from an added id and accept it only when it is non-empty, at most 100 characters long, not `.` or `..`, and contains no `/`, no control character (`\u0000`-`\u001F`, `\u007F`) and no lone surrogate, answering `400` with code `VALIDATION_FAILED` otherwise.

#### Scenario: Surrounding spaces are stripped
- **WHEN** a client adds `"  acme-crm "`
- **THEN** the answer is `201` with `id` `acme-crm`

#### Scenario: Any characters but a slash are accepted
- **WHEN** a client adds `"Acme CRM_2.0"`
- **THEN** the answer is `201` with `id` `Acme CRM_2.0`

#### Scenario: Invalid id is refused
- **WHEN** a client adds an id that is empty, only spaces, `.` or `..`, contains `/`, a control character or a lone surrogate, is longer than 100 characters, is not a string, or the body has no `id`
- **THEN** the answer is `400` with code `VALIDATION_FAILED`, and nothing is added

### Requirement: List tracked competitors
`GET /api/competitors` SHALL answer `200` with every competitor tracked now as `[{ "id", "createdAt", "lastPoll", "lastChange" }]`, sorted by id, and without the removed ones; `lastPoll` is `{ "fetchedAt", "outcome", "failure" }` of its newest finished poll, or `null` when it has none; `lastChange` is `{ "fetchedAt", "summary", "summarySource", "summaryStatus", "changes" }` of its newest changed poll, or `null` when it has none.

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
- **THEN** `acme-crm` has `lastChange` with the newer change's `fetchedAt`, `summaryStatus` `DONE`, its summary and `summarySource` `LLM`, and `orbit-hr` has `lastChange` `null`

#### Scenario: A code change in the list
- **WHEN** the newest change of `acme-crm` changed only its price from `$49/mo` to `$59/mo`
- **THEN** its `lastChange` has `summaryStatus` `DONE`, `summary` `Price changed from $49/mo to $59/mo.`, `summarySource` `CODE` and `changes` `["PRICE_CHANGED"]`

### Requirement: Remove a competitor
`DELETE /api/competitors/:id` SHALL stop tracking the id and answer `204` when it is tracked now, and answer `404` with code `NOT_FOUND` otherwise.

#### Scenario: Remove a tracked id
- **WHEN** a client removes an id that is tracked now
- **THEN** the answer is `204` and the id is no longer listed

#### Scenario: Remove an id not tracked
- **WHEN** a client removes an id that was never added, or was already removed
- **THEN** the answer is `404` with code `NOT_FOUND`

#### Scenario: Two removes of one id at once
- **WHEN** two clients remove the same tracked id at the same time
- **THEN** one answer is `204` and the other is `404` with code `NOT_FOUND`

#### Scenario: Remove an id with special characters
- **WHEN** a client removes the tracked id `Acme CRM_2.0` with the id URI-encoded in the path
- **THEN** the answer is `204` and the id is no longer listed

### Requirement: Add a removed competitor again
Adding an id that was removed SHALL track the same competitor again, answering `201` with the `createdAt` of its first add, so its earlier history stays with it.

#### Scenario: Add a removed id again
- **WHEN** a client removes `acme-crm` and later adds `acme-crm` again
- **THEN** the answer is `201`, `acme-crm` is listed, and its `createdAt` is still the time of the first add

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
