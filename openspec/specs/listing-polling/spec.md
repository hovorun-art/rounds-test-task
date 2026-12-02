# listing-polling Specification

## Purpose
Polls the listing of every tracked competitor from the listing source on an interval within its rate limit, keeps every poll, and marks the polls that changed something that matters.

## Requirements

### Requirement: Poll due competitors
The server SHALL poll every tracked competitor of its share whose last poll started at least the configured interval ago and that has no poll in progress, the most overdue first and never polled ones before them, and SHALL not poll a removed competitor.

#### Scenario: A tracked competitor is polled
- **WHEN** `acme-crm` is tracked and has never been polled
- **THEN** the listing source is asked for `acme-crm` and its timeline holds one finished poll

#### Scenario: A competitor polled within the interval is not polled again
- **WHEN** `acme-crm` finished a poll less than the configured interval ago
- **THEN** the listing source is not asked for `acme-crm`

#### Scenario: A competitor is polled again after the interval
- **WHEN** the last poll of `acme-crm` started more than the configured interval ago
- **THEN** the listing source is asked for `acme-crm` again and its timeline holds two polls

#### Scenario: Never polled and longest waiting go first
- **WHEN** `orbit-hr` was polled long ago, `acme-crm` more recently, both are due, and `north-analytics` was never polled
- **THEN** the source is asked for `north-analytics`, then `orbit-hr`, then `acme-crm`

#### Scenario: A removed competitor is not polled
- **WHEN** `acme-crm` was removed
- **THEN** the listing source is not asked for `acme-crm`

#### Scenario: Removed while due
- **WHEN** `acme-crm` is due and is removed before its poll starts
- **THEN** no poll of `acme-crm` is stored and the source is not asked for it

#### Scenario: A competitor with a poll in progress is not polled again
- **WHEN** a poll of `acme-crm` is still waiting for the source and the interval passes
- **THEN** no second poll of `acme-crm` starts

#### Scenario: Added competitor is polled
- **WHEN** `acme-crm` is added through the server that polls its share
- **THEN** it is polled without waiting for the configured refresh period

#### Scenario: Too many to fit the rate
- **WHEN** more competitors are tracked than the configured rate can poll within the interval
- **THEN** each is polled about once per number of competitors divided by the rate, and none waits much longer than the others

### Requirement: Stay within the source rate limit
The server SHALL send the listing source at most the configured number of requests per second divided by the configured instance count, and on a `429` answer SHALL send no request for the time in its `Retry-After`, then ask again within the same poll.

#### Scenario: Requests are spaced by the rate
- **WHEN** several competitors are due at once
- **THEN** consecutive requests to the source are at least one second divided by the instance's rate apart

#### Scenario: A 429 pauses all polling
- **WHEN** the source answers `429` with `Retry-After` for `acme-crm` while `orbit-hr` is also due on the same instance
- **THEN** no request of that instance reaches the source until that time has passed, and then `acme-crm` is asked again

#### Scenario: A 429 retry is the same poll
- **WHEN** the source answers `429` once for `acme-crm` and then its listing
- **THEN** the timeline of `acme-crm` holds one poll, with the listing

#### Scenario: Still rate limited at the deadline
- **WHEN** the source keeps answering `429` for `acme-crm` until no request could end by the poll's configured deadline
- **THEN** the poll is finished as failed with reason `RATE_LIMITED`

### Requirement: Keep every poll
The server SHALL keep every finished poll with its finish time and its outcome: a listing, not listed (`404`), or failed with one reason: `TIMEOUT` (no answer within the configured request timeout), `UNREACHABLE`, `ERROR_STATUS` (any status but `200`, `404` and `429`), `UNREADABLE` (a body that is not a listing), `RATE_LIMITED` or `INTERRUPTED`.

#### Scenario: A listing is kept
- **WHEN** the source answers `200` with a listing for `acme-crm`
- **THEN** the poll is kept as listed with its title, tagline, description and price

#### Scenario: Not listed is kept
- **WHEN** the source answers `404` for `acme-crm`
- **THEN** the poll is kept as not listed, with no listing

#### Scenario: Failures are kept with their reason
- **WHEN** the source does not answer within the request timeout, cannot be reached, answers `500`, or answers `200` with a body that is not JSON
- **THEN** the poll is kept as failed with reason `TIMEOUT`, `UNREACHABLE`, `ERROR_STATUS` or `UNREADABLE` in that order

#### Scenario: A hanging source does not hold up others
- **WHEN** the source hangs on `acme-crm` and `orbit-hr` is due
- **THEN** `acme-crm` is kept as failed with reason `TIMEOUT` and `orbit-hr` is polled

### Requirement: Finish a stuck poll
The server SHALL finish a poll still in progress past its configured deadline plus the configured margin as failed with reason `INTERRUPTED` within the configured refresh period, and a later answer for that poll SHALL change nothing.

#### Scenario: A poll left by a crash is finished
- **WHEN** a poll of `acme-crm` was started and the server stopped before it finished
- **THEN** after the deadline plus the margin and at most one refresh period the poll is finished as failed with reason `INTERRUPTED`, and `acme-crm` is polled again

#### Scenario: A late answer does not finish a swept poll
- **WHEN** a poll was finished as `INTERRUPTED` and its answer arrives afterwards
- **THEN** the poll stays failed with reason `INTERRUPTED`

### Requirement: Normalize the fields that matter
The server SHALL compare and keep title, tagline, description and price after trimming, collapsing whitespace and decoding HTML entities, SHALL read a price as amount, currency and period (month or year), a free price as amount 0, and keep a price it cannot read as text only, and SHALL ignore every other field.

#### Scenario: Whitespace and entities do not matter
- **WHEN** one answer has the title `Acme &amp; Co` and the next `  Acme   & Co `
- **THEN** the second poll is not changed and both show the title `Acme & Co`

#### Scenario: Price formats do not matter
- **WHEN** one answer has the price `$39/mo` and the next `$39.00/mo`
- **THEN** the second poll is not changed

#### Scenario: Free prices are equal
- **WHEN** one answer has the price `Free` and the next `$0/mo`
- **THEN** the second poll is not changed

#### Scenario: An unreadable price is compared as text
- **WHEN** one answer has the price `Contact sales` and the next `Contact us`
- **THEN** the second poll is changed

#### Scenario: Other fields are ignored
- **WHEN** two answers differ only in `requestId`, `renderedAt`, `viewerCount`, `cache` and `promoBanner`
- **THEN** the second poll is not changed

### Requirement: Mark changed polls
A finished poll SHALL be changed when its title, tagline, description or price differs from the last listed or not-listed poll before it, or when the competitor went from listed to not listed or back; a missing, empty or `null` field counts as removed, and the first poll and failed polls SHALL never be changed.

#### Scenario: A field change is a change
- **WHEN** the tagline of `acme-crm` differs from its last listing
- **THEN** the poll is changed

#### Scenario: Same listing is not a change
- **WHEN** the listing equals the last listing after normalization
- **THEN** the poll is not changed

#### Scenario: A missing field is a change
- **WHEN** an answer has no `tagline` and the last listing had one
- **THEN** the poll is changed and shows no tagline

#### Scenario: Delisted and back are changes
- **WHEN** a listed competitor answers `404`, and later answers a listing again
- **THEN** both polls are changed

#### Scenario: The first poll is not a change
- **WHEN** a competitor is polled for the first time
- **THEN** the poll is not changed

#### Scenario: Failed polls are skipped
- **WHEN** a listed poll, then a failed one, then the same listing again
- **THEN** neither the failed poll nor the last one is changed

### Requirement: Do not wait for polls in flight
The server SHALL start the next due poll at the next free request of its rate while earlier polls still wait for the source, up to the configured number of polls in flight.

#### Scenario: A slow answer does not hold up others
- **WHEN** the source takes several seconds to answer `acme-crm` and `orbit-hr` is due
- **THEN** the request for `orbit-hr` is sent at the next free request of the rate, before `acme-crm` is answered

#### Scenario: Polls in flight are capped
- **WHEN** the configured number of polls wait for the source and another competitor is due
- **THEN** no new request is sent until one of them finishes

### Requirement: Split competitors between instances
A server configured with an instance index and an instance count SHALL poll only the competitors whose id falls to its index.

#### Scenario: Each instance polls its share
- **WHEN** two instances with indexes 0 and 1 of 2 run and ten competitors are tracked
- **THEN** each competitor is polled by exactly one of them

#### Scenario: One instance polls all
- **WHEN** the instance count is 1
- **THEN** the instance polls every tracked competitor

### Requirement: Report the polling budget
The server SHALL log every configured report period the requests it sent of its budget, the time it takes to poll each of its competitors once, and its most overdue competitor with how long it is overdue.

#### Scenario: Budget report
- **WHEN** a report period passes while competitors are polled
- **THEN** one log entry holds the requests sent, the budget, the cycle time and the most overdue competitor

### Requirement: Keep polls for the retention
The server SHALL keep every poll for at least the configured retention in days and, at start and every UTC midnight, SHALL delete the polls of each UTC day older than the retention, with their summaries and the listing states no kept poll uses, retrying a failed run after a growing pause up to the configured number of attempts.

#### Scenario: An expired day is deleted at midnight
- **WHEN** a UTC midnight passes and the polls of one day became older than the retention
- **THEN** those polls and their summaries are gone and the polls of the next day are still there

#### Scenario: Polls within the retention are kept
- **WHEN** a poll of `acme-crm` is younger than the retention
- **THEN** it is still listed on the timeline after any midnight

#### Scenario: Days missed while stopped are caught up
- **WHEN** the server was stopped over several midnights and starts again
- **THEN** every day older than the retention is deleted at start, and polls are stored as usual

#### Scenario: Polls are stored on any day
- **WHEN** the server starts and polls on a day it has not seen before, up to the configured days ahead
- **THEN** each poll is stored and listed on the timeline

#### Scenario: A failed run is retried
- **WHEN** the deletion of an expired day fails once
- **THEN** it is retried after the configured pause, the failure is logged, and the day is deleted

#### Scenario: Unused listing states are deleted
- **WHEN** a listing state older than the retention is used by no kept poll
- **THEN** it is deleted, and a later answer with the same listing stores a poll with a new state

#### Scenario: A used listing state is kept
- **WHEN** a listing state older than the retention is used by a kept poll
- **THEN** it is kept, and the poll still shows its listing
