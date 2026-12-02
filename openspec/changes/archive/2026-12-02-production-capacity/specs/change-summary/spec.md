# Spec Delta

## MODIFIED Requirements

### Requirement: Removed competitors wait
A waiting summary of a competitor removed from tracking SHALL NOT be worked on until the id is added again, and SHALL be deleted with its poll when the poll is older than the configured retention.

#### Scenario: Removed competitor waits
- **WHEN** a poll of `ferry-pay` waits for the LLM and `ferry-pay` is removed
- **THEN** no call is made for it

#### Scenario: Re-added competitor resumes
- **WHEN** `ferry-pay` is added again
- **THEN** its waiting summary is worked on

#### Scenario: A waiting summary expires with its poll
- **WHEN** `ferry-pay` stays removed until its waiting poll is older than the retention
- **THEN** the poll and its summary are gone, and no call is ever made for it

## ADDED Requirements

### Requirement: Summaries expire with their poll
A summary SHALL be deleted with its poll when the poll is older than the configured retention, and SHALL be kept as long as its poll is kept.

#### Scenario: Summary deleted with its poll
- **WHEN** a changed poll of `acme-crm` with a done summary becomes older than the retention
- **THEN** the poll and its summary are gone after the next midnight

#### Scenario: Summary deleted while worked on
- **WHEN** a summary is deleted with its poll while the summarizer works on it
- **THEN** the summarizer goes on with the other summaries and nothing else changes

### Requirement: Earlier values come from kept polls
A tagline or description SHALL count as going back to an earlier value only when that value is in a poll of the competitor still kept; a value seen only in deleted polls SHALL count as new.

#### Scenario: Revert to a kept value by code
- **WHEN** the tagline of `acme-crm` goes back to a value of one of its kept polls
- **THEN** its summary is done by code with the change kind `TAGLINE_REVERTED`

#### Scenario: Revert to an expired value goes to the LLM
- **WHEN** the tagline of `acme-crm` goes back to a value seen only in polls older than the retention
- **THEN** one LLM call is made for that poll
