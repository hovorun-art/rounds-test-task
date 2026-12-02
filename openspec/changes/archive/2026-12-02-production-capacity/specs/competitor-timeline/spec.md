# Spec Delta

## MODIFIED Requirements

### Requirement: List the polls of a competitor
`GET /api/competitors/:id/snapshots` SHALL answer `200` with the kept finished polls of a tracked competitor, newest first, one page at a time with older pages through `before` (a finish time), each as `{ "id", "fetchedAt", "outcome", "changed", "listing", "failure", "previous", "summary", "summaryStatus", "changes" }`, and `404` with code `NOT_FOUND` for an id not tracked now.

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
- **WHEN** `acme-crm` was polled, removed and added again within the retention
- **THEN** its kept polls from before the removal are listed

#### Scenario: Invalid query is refused
- **WHEN** `before` is not an ISO 8601 time or `changed` is neither `true` nor `false`
- **THEN** the answer is `400` with code `VALIDATION_FAILED`

#### Scenario: A changed poll carries its summary state
- **WHEN** a poll of `acme-crm` changed and waits for the LLM
- **THEN** it has `summaryStatus` `PENDING`, `summary` `null` and `changes` `null`

#### Scenario: An LLM summary
- **WHEN** the LLM wrote the summary of a changed poll
- **THEN** it has `summaryStatus` `DONE`, `summary` the written text and `changes` `null`

#### Scenario: A code summary
- **WHEN** code covers a changed poll that renamed the product and changed its price
- **THEN** it has `summaryStatus` `DONE`, `summary` `null` and `changes` `["RENAMED", "PRICE_CHANGED"]`, whose values are read from `listing` and `previous`

#### Scenario: No summary and why
- **WHEN** a changed poll's summary ended unusable, unavailable or at the cap
- **THEN** it has `summaryStatus` `UNUSABLE`, `UNAVAILABLE` or `CAP_REACHED` and `summary` `null`

#### Scenario: An unchanged poll has no summary state
- **WHEN** a poll of `acme-crm` did not change
- **THEN** it has `summary`, `summaryStatus` and `changes` `null`

#### Scenario: Expired polls are not listed
- **WHEN** some polls of `acme-crm` are older than the retention and were deleted
- **THEN** the oldest page ends at its oldest kept poll

## ADDED Requirements

### Requirement: History starts at the oldest kept poll
The previous poll, the price history and the current listing SHALL be read from the kept polls only, as if the competitor's history began at its oldest kept poll.

#### Scenario: Since starts at the oldest kept poll
- **WHEN** the title of `acme-crm` has not changed since a poll older than the retention
- **THEN** `since.title` of its current listing is the `fetchedAt` of its oldest kept poll

#### Scenario: Price history starts at the oldest kept poll
- **WHEN** the polls of `acme-crm` older than the retention were deleted
- **THEN** its first price point is the price at its oldest kept listed or not-listed poll

#### Scenario: Previous across a long gap
- **WHEN** `acme-crm` had failed polls for days within the retention and then changed its price
- **THEN** the changed poll is marked changed and its `previous` is its last listed poll before the gap
