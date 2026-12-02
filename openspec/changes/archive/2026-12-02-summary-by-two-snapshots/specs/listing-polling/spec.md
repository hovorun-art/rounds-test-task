## MODIFIED Requirements

### Requirement: Keep polls for the retention
The server SHALL keep every poll for at least the configured retention in days and, at start and every UTC midnight, SHALL delete the polls of each UTC day older than the retention, with their summaries and the listing states that no poll found or compared with within the retention and no kept poll or summary uses, retrying a failed run after a growing pause up to the configured number of attempts.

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
