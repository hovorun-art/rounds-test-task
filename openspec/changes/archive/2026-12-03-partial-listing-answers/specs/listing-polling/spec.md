# Spec Delta

## MODIFIED Requirements

### Requirement: Mark changed polls
A finished poll SHALL be changed when its title, tagline, description or price differs from the last listed or not-listed poll before it, or when the competitor went from listed to not listed or back; a field the answer lacks (missing, empty or `null`) keeps its value from the last listed poll until the configured number of listed polls in a row lack it, then counts as removed, and the first poll and failed polls SHALL never be changed.

#### Scenario: A field change is a change
- **WHEN** the tagline of `acme-crm` differs from its last listing
- **THEN** the poll is changed

#### Scenario: Same listing is not a change
- **WHEN** the listing equals the last listing after normalization
- **THEN** the poll is not changed

#### Scenario: A lacking field is kept
- **WHEN** an answer has no `tagline`, the rest equals the last listing, and the last listed poll had tagline `Sell more`
- **THEN** the poll is not changed and its listing has tagline `Sell more`

#### Scenario: A lacking field with a real change
- **WHEN** an answer has an empty `tagline` and price `$59/mo`, and the last listed poll had tagline `Sell more` and price `$49/mo`
- **THEN** the poll is changed, its listing has tagline `Sell more` and price `$59/mo`, and its change is the price only

#### Scenario: A missing field is a change
- **WHEN** the configured count is 2 and two listed polls in a row answer `tagline` `null` after a poll with tagline `Sell more`
- **THEN** the first of them is not changed and keeps `Sell more`, and the second is changed and shows no tagline

#### Scenario: A field back after one lacking poll
- **WHEN** a poll lacks the tagline and the next poll answers the same tagline as before
- **THEN** neither poll is changed

#### Scenario: A lacking field already empty
- **WHEN** an answer has no `tagline` and the last listed poll had none either
- **THEN** the poll is not changed

#### Scenario: A lacking field on the first poll
- **WHEN** the first poll of a competitor answers with no `tagline`
- **THEN** the poll is not changed and its listing has no tagline

#### Scenario: A lacking field across a delisting
- **WHEN** a poll with tagline `Sell more`, then a `404`, then a listed answer with no `tagline` and the rest the same
- **THEN** the last poll is changed (back to listed) and its listing has tagline `Sell more`

#### Scenario: The run counts listed polls only
- **WHEN** the configured count is 2 and a listed poll lacks the tagline, then a poll answers `404`, then a poll fails, then a listed poll lacks the tagline
- **THEN** the last poll shows no tagline

#### Scenario: A poll records what its answer lacked
- **WHEN** a listed answer has no `tagline` and an empty `price`
- **THEN** the poll's `missing` is `["TAGLINE", "PRICE"]`, and it is `[]` for a whole answer, a not-listed poll and a failed poll

#### Scenario: Delisted and back are changes
- **WHEN** a listed competitor answers `404`, and later answers a listing again
- **THEN** both polls are changed

#### Scenario: The first poll is not a change
- **WHEN** a competitor is polled for the first time
- **THEN** the poll is not changed

#### Scenario: Failed polls are skipped
- **WHEN** a listed poll, then a failed one, then the same listing again
- **THEN** neither the failed poll nor the last one is changed
