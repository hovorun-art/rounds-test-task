# Spec Delta

## MODIFIED Requirements

### Requirement: Normalize the fields that matter
The server SHALL compare and keep title, tagline, description and price after trimming, collapsing whitespace and decoding HTML entities, SHALL read a price as amount, currency and period (month or year), a free price as amount 0, and keep a price it cannot read as text only, and SHALL ignore every other field when it compares two answers (`promoBanner` is kept as a banner of the competitor, apart from the listing).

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

### Requirement: Keep polls for the retention
The server SHALL keep every poll for at least the configured retention in days and, at start and every UTC midnight, SHALL delete the polls of each UTC day older than the retention, with their summaries and the listing states that no poll found or compared with within the retention and no kept poll or summary uses, and the banners last seen before the retention, retrying a failed run after a growing pause up to the configured number of attempts.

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
- **WHEN** no poll found or compared with a listing state within the retention, and no kept poll or summary uses it
- **THEN** it is deleted, and a later answer with the same listing stores a poll with a new state

#### Scenario: A used listing state is kept
- **WHEN** a listing state is used by a kept poll
- **THEN** it is kept, and the poll still shows its listing

#### Scenario: A listing state found again is kept
- **WHEN** a listing state created before the retention is found again by a poll that is not changed
- **THEN** it is kept after the next midnight, and that poll is stored on it

#### Scenario: A listing a summary compares with is kept
- **WHEN** the only kept use of a listing state is as the listing before of a kept changed poll
- **THEN** it is kept after the next midnight

#### Scenario: Old banners are deleted
- **WHEN** a UTC midnight passes and the banner `Black Friday` of `acme-crm` was last seen before the retention
- **THEN** it is deleted, and a later listed answer with `Black Friday` keeps it again as a new banner

#### Scenario: Banners seen within the retention are kept
- **WHEN** a banner was last seen within the retention, or a poll marks it seen while the midnight run deletes old banners
- **THEN** it is kept after that run
