# Spec Delta

## MODIFIED Requirements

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
