# listing-polling Specification

## Purpose
Polls the listing of every tracked competitor from the listing source on an interval within its rate limit, keeps every poll, and marks the polls that changed something that matters.

## Requirements

### Requirement: Poll due competitors
The server SHALL poll every tracked competitor that has no poll started within the configured interval and no poll in progress, those polled longest ago first and never polled ones before them, and SHALL not poll a removed competitor.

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

#### Scenario: A competitor with a poll in progress is not polled again
- **WHEN** a poll of `acme-crm` is still waiting for the source and the interval passes
- **THEN** no second poll of `acme-crm` starts

### Requirement: Stay within the source rate limit
The server SHALL send the listing source at most the configured number of requests per second, and on a `429` answer SHALL send no request for the time in its `Retry-After`, then ask again within the same poll.

#### Scenario: Requests are spaced by the rate
- **WHEN** several competitors are due at once
- **THEN** consecutive requests to the source are at least one second divided by the configured rate apart

#### Scenario: A 429 pauses all polling
- **WHEN** the source answers `429` with `Retry-After` for `acme-crm` while `orbit-hr` is also due
- **THEN** no request reaches the source until that time has passed, and then `acme-crm` is asked again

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
The server SHALL finish a poll still in progress past its configured deadline plus the configured margin as failed with reason `INTERRUPTED`, and a later answer for that poll SHALL change nothing.

#### Scenario: A poll left by a crash is finished
- **WHEN** a poll of `acme-crm` was started and the server stopped before it finished
- **THEN** after the deadline plus the margin the poll is finished as failed with reason `INTERRUPTED`, and `acme-crm` is polled again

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
