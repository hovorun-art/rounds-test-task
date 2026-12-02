## MODIFIED Requirements

### Requirement: Poll due competitors
The server SHALL poll every tracked competitor whose last poll started at least the configured interval ago and that has no poll in progress, the most overdue first and never polled ones before them, and SHALL not poll a removed competitor.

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
- **WHEN** `acme-crm` is added
- **THEN** it is polled without waiting for the configured refresh period

#### Scenario: Too many to fit the rate
- **WHEN** more competitors are tracked than the configured rate can poll within the interval
- **THEN** each is polled about once per number of competitors divided by the rate, and none waits much longer than the others

### Requirement: Stay within the source rate limit
The server SHALL send the listing source at most the configured number of requests per second, and on a `429` answer SHALL send no request for the time in its `Retry-After`, then ask again within the same poll.

#### Scenario: Requests are spaced by the rate
- **WHEN** several competitors are due at once
- **THEN** consecutive requests to the source are at least one second divided by the configured rate apart

#### Scenario: A 429 pauses all polling
- **WHEN** the source answers `429` with `Retry-After` for `acme-crm` while `orbit-hr` is also due
- **THEN** no request of the server reaches the source until that time has passed, and then `acme-crm` is asked again

#### Scenario: A 429 retry is the same poll
- **WHEN** the source answers `429` once for `acme-crm` and then its listing
- **THEN** the timeline of `acme-crm` holds one poll, with the listing

#### Scenario: Still rate limited at the deadline
- **WHEN** the source keeps answering `429` for `acme-crm` until no request could end by the poll's configured deadline
- **THEN** the poll is finished as failed with reason `RATE_LIMITED`

## REMOVED Requirements

### Requirement: Split competitors between instances
**Reason**: one server keeps up with every competitor at the source's rate, so the split is unused complexity.
**Migration**: run one server; the instance index and count settings are no longer read, and the server polls every tracked competitor at the configured rate.
