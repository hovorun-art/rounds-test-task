# change-summary Specification

## Purpose
Gives each changed poll a summary, written by code for the exact changes and by the LLM for new texts, under a daily LLM call cap, with retries, and a clear status when there is none.

## Requirements

### Requirement: Code writes the exact changes
A changed poll SHALL get a summary written by code, with no LLM call, when every change it holds is a price change, a rename, a delisting, a return with no new tagline or description, a first listing after polls that found none, a tagline or description that went back to an earlier value of that competitor, or a removed tagline or description.

#### Scenario: Price change by code
- **WHEN** a poll of `acme-crm` changes only its price from `$49/mo` to `$59/mo`
- **THEN** its summary is done by code with the change kind `PRICE_CHANGED`, and no LLM call is made

#### Scenario: Rename by code
- **WHEN** a poll of `acme-crm` changes only its title
- **THEN** its summary is done by code with the change kind `RENAMED`

#### Scenario: Delisting by code
- **WHEN** a poll of `acme-crm` answers `404` after a listed poll
- **THEN** its summary is done by code with the change kind `DELISTED`

#### Scenario: Return by code
- **WHEN** `acme-crm` is listed again after `404` polls with the same tagline and description as its last listing before them
- **THEN** its summary is done by code with the change kind `BACK`

#### Scenario: First listing by code
- **WHEN** the polls of `acme-crm` answered `404` since it was added and a poll then gets a listing
- **THEN** its summary is done by code with the change kind `NOW_LISTED`

#### Scenario: A/B flip by code
- **WHEN** the tagline of `acme-crm` goes from A to B and later back to A
- **THEN** the poll that brings A back is done by code with the change kind `TAGLINE_REVERTED`

#### Scenario: Removed text by code
- **WHEN** a poll of `acme-crm` loses its description
- **THEN** its summary is done by code with the change kind `DESCRIPTION_REMOVED`

#### Scenario: Several code changes in one poll
- **WHEN** a poll of `acme-crm` changes its title and its price
- **THEN** its summary is done by code with the change kinds `RENAMED` and `PRICE_CHANGED`

### Requirement: The LLM writes new texts
A changed poll with a new tagline or description (one not seen before for that competitor, including on a return compared with the last listing before the delisting) SHALL get one LLM call that covers every field changed in that poll, and its summary SHALL be the answer as plain text.

#### Scenario: New tagline goes to the LLM
- **WHEN** a poll of `acme-crm` changes its tagline to a text never seen for it
- **THEN** one LLM call is made for that poll and its summary is pending until the answer

#### Scenario: One call covers the whole change
- **WHEN** a poll of `acme-crm` changes its tagline to a new text and its price
- **THEN** one LLM call is made whose input holds both the tagline and the price before and after

#### Scenario: Return with a new tagline
- **WHEN** `acme-crm` is listed again after `404` polls with a tagline different from its last listing before them
- **THEN** that poll gets one LLM call

#### Scenario: Usable answer is the summary
- **WHEN** the LLM answers a non-empty text within the configured length
- **THEN** the poll's summary is done with that text, trimmed

### Requirement: The LLM input
The LLM call SHALL go to the configured OpenAI-compatible endpoint with the configured key and model, ask for a summary of up to the configured length, put the changed fields before the rest, and send only the changed part with some context around it for a field longer than the configured size.

#### Scenario: Changed fields first
- **WHEN** a poll of `acme-crm` changes its tagline
- **THEN** the user message of the call starts with the tagline before and after

#### Scenario: A long field sends its changed part
- **WHEN** a description longer than the configured size gets one sentence added at its end
- **THEN** the call holds the added sentence with some text before it, and not the whole description twice

#### Scenario: Configured endpoint
- **WHEN** the endpoint, key and model are configured
- **THEN** the call is a `POST` to `<endpoint>/chat/completions` with that key as a bearer token and that model

### Requirement: Unusable answers
An LLM answer that is empty, longer than the configured maximum or cut off by the model SHALL end the poll's summary as unusable, and the call SHALL count against the cap.

#### Scenario: Empty answer
- **WHEN** the LLM answers only spaces
- **THEN** the summary ends unusable and the day's call count goes up by one

#### Scenario: Too long answer
- **WHEN** the LLM answers a text longer than the configured maximum
- **THEN** the summary ends unusable

#### Scenario: Cut off answer
- **WHEN** the LLM answers with `finish_reason` `length`
- **THEN** the summary ends unusable

### Requirement: Retries of a failed call
A call that times out, fails to connect or gets any error answer other than `429` SHALL be retried after a growing pause, SHALL NOT count against the cap, and after the configured number of attempts SHALL end the summary as unavailable.

#### Scenario: Retry after a failure
- **WHEN** the LLM answers `500` to the first call of a poll and a usable text to the next
- **THEN** the summary is done with that text, the second call came after the configured pause, and the day's call count went up by one

#### Scenario: Timeout is a failure
- **WHEN** the LLM takes longer than the configured timeout
- **THEN** the call is dropped and retried like a failure

#### Scenario: Unavailable after the last attempt
- **WHEN** every attempt of a poll fails
- **THEN** after the configured number of attempts the summary ends unavailable and the day's call count is unchanged

#### Scenario: Wrong key is a failure
- **WHEN** the LLM answers `401`
- **THEN** the call is retried like a failure and an error is logged

### Requirement: Too many requests
An LLM `429` SHALL NOT spend an attempt or count against the cap: the poll waits for its `Retry-After` (or the growing pause when it has none), and after the configured number of `429` in a row the summarizer SHALL make no call for the configured pause.

#### Scenario: 429 waits as told
- **WHEN** the LLM answers `429` with `Retry-After: 30`
- **THEN** the poll's summary stays pending, is not asked again before 30 seconds, and its attempts are unchanged

#### Scenario: 429 in a row pauses all calls
- **WHEN** the LLM answers `429` the configured number of times in a row
- **THEN** no call is made for any poll during the configured pause, and the summaries stay pending

### Requirement: Daily cap
The summarizer SHALL make at most the configured number of counted calls per UTC day, across all competitors and server processes; over the cap the waiting summaries SHALL wait, oldest poll first, for the next UTC day.

#### Scenario: Cap reached waits for the next day
- **WHEN** the day's count has reached the cap and a poll of `acme-crm` from an hour ago waits for the LLM
- **THEN** no call is made and its summary stays pending until the next UTC midnight

#### Scenario: Oldest first
- **WHEN** two polls wait for the LLM
- **THEN** the call for the older poll is made first

#### Scenario: The cap holds with two summarizers
- **WHEN** two summarizers run against one database with one call left under the cap
- **THEN** only one of them makes a call

### Requirement: Giving up at the cap
While the day's cap is reached, a summary that needs the LLM and whose poll is older than the configured age SHALL end as "daily LLM limit reached"; a summary code can write never ends that way.

#### Scenario: Old change gives up at the cap
- **WHEN** the cap is reached and a poll older than the configured age waits for the LLM
- **THEN** its summary ends with the reason daily LLM limit reached

#### Scenario: Code-covered change is not given up
- **WHEN** the cap is reached and a stored price change older than the configured age has no summary yet
- **THEN** its summary is done by code

### Requirement: Summaries never cost a poll
A problem with the LLM SHALL never change, delay or lose a poll; a classification that fails SHALL still store the poll, with its summary pending for the summarizer to classify.

#### Scenario: LLM down, polls stored
- **WHEN** the LLM fails every call
- **THEN** every poll is stored as usual with its listing and changed flag

#### Scenario: Classification fails in the poll
- **WHEN** the poll cannot classify its change
- **THEN** the poll is stored as changed and its summary is pending, then classified by the summarizer

### Requirement: Work survives a restart
Waiting summaries SHALL survive a restart of the server; a summary whose work stopped with the process SHALL be taken again after the configured lease, and one taken more than the configured number of attempts SHALL end unavailable.

#### Scenario: Taken again after a crash
- **WHEN** the server stops while a call for a poll is running
- **THEN** after a restart and the configured lease the poll is asked again

#### Scenario: A row that keeps crashing ends
- **WHEN** the work on a poll's summary stopped the process the configured number of times
- **THEN** the next take ends its summary unavailable without a call

### Requirement: Stored changes are summarized
Changed polls stored before this change SHALL get summaries like new ones, oldest first.

#### Scenario: Stored change gets a summary
- **WHEN** a changed poll of `acme-crm` was stored before summaries existed
- **THEN** it gets a summary by code or by the LLM, as a new one would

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

### Requirement: Unread price stays text
A price the strict parser cannot read SHALL be handed to the price parser fallback, and while the fallback is not implemented the price SHALL stay as its text with no amount, and the poll SHALL be stored as usual.

#### Scenario: Unread price stays text
- **WHEN** a listing has the price `Contact sales`
- **THEN** the poll is stored with price text `Contact sales` and amount, currency and period `null`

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
