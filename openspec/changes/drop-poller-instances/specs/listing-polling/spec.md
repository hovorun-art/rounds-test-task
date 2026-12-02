## MODIFIED Requirements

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
