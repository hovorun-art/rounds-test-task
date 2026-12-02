## MODIFIED Requirements

### Requirement: The LLM writes new texts
A changed poll whose title changed, or whose tagline or description changed to a text that is not empty, compared with the listing before it, SHALL get one LLM call that covers every field changed in that poll, and its summary SHALL be the answer as plain text.

#### Scenario: Rename goes to the LLM
- **WHEN** a poll of `acme-crm` changes only its title
- **THEN** one LLM call is made for that poll and its summary is pending until the answer

#### Scenario: New tagline goes to the LLM
- **WHEN** a poll of `acme-crm` changes its tagline to another text
- **THEN** one LLM call is made for that poll and its summary is pending until the answer

#### Scenario: A/B flip goes to the LLM once per pair
- **WHEN** the tagline of `acme-crm` goes from A to B and then back to A
- **THEN** the poll that brings A back gets its own LLM call, since A after B is a pair not summarized before

#### Scenario: One call covers the whole change
- **WHEN** a poll of `acme-crm` changes its title and its price
- **THEN** one LLM call is made whose input holds both the title and the price before and after, and no code kinds are written

#### Scenario: Return with a new tagline
- **WHEN** `acme-crm` is listed again after `404` polls with a tagline different from its last listing before them
- **THEN** that poll gets one LLM call whose input compares with that last listing

#### Scenario: Usable answer is the summary
- **WHEN** the LLM answers a non-empty text within the configured length
- **THEN** the poll's summary is done with that text, trimmed

### Requirement: Giving up at the cap
While the day's cap is reached, a summary that needs the LLM and whose poll is older than the configured age SHALL end as "daily LLM limit reached"; a summary code writes is done when its poll is stored and never ends that way.

#### Scenario: Old change gives up at the cap
- **WHEN** the cap is reached and a poll older than the configured age waits for the LLM
- **THEN** its summary ends with the reason daily LLM limit reached

#### Scenario: Code-covered change is not given up
- **WHEN** the cap is reached and a poll changes only its price
- **THEN** its summary is done by code when the poll is stored

## ADDED Requirements

### Requirement: Code writes the simple changes
A changed poll SHALL get a summary written by code, with no LLM call, when every change it holds, compared with the listing before it (the poll before, or the last listing before `404` polls), is a price change, a delisting, a return, a first listing after polls that found none, or a removed tagline or description.

#### Scenario: Price change by code
- **WHEN** a poll of `acme-crm` changes only its price from `$49/mo` to `$59/mo`
- **THEN** its summary is done by code with the change kind `PRICE_CHANGED`, and no LLM call is made

#### Scenario: Delisting by code
- **WHEN** a poll of `acme-crm` answers `404` after a listed poll
- **THEN** its summary is done by code with the change kind `DELISTED`

#### Scenario: Return by code
- **WHEN** `acme-crm` is listed again after `404` polls with the same title, tagline and description as its last listing before them
- **THEN** its summary is done by code with the change kind `BACK`

#### Scenario: Return with a new price by code
- **WHEN** `acme-crm` is listed again after `404` polls with only its price different from its last listing before them
- **THEN** its summary is done by code with the change kinds `BACK` and `PRICE_CHANGED`

#### Scenario: First listing by code
- **WHEN** the polls of `acme-crm` answered `404` since it was added and a poll then gets a listing
- **THEN** its summary is done by code with the change kind `NOW_LISTED`

#### Scenario: Removed text by code
- **WHEN** a poll of `acme-crm` loses its description
- **THEN** its summary is done by code with the change kind `DESCRIPTION_REMOVED`

#### Scenario: Several code changes in one poll
- **WHEN** a poll of `acme-crm` changes its price and loses its tagline
- **THEN** its summary is done by code with the change kinds `PRICE_CHANGED` and `TAGLINE_REMOVED`

### Requirement: A poll is never lost to its summary
A problem with the LLM or with the lookup of a summary to reuse SHALL never change, delay or lose a poll; the only poll a summary can cost is one whose listing before is deleted by the retention cleanup between the poll's read of it and its mark, which ends interrupted.

#### Scenario: LLM down, polls stored
- **WHEN** the LLM fails every call
- **THEN** every poll is stored as usual with its listing and changed flag

#### Scenario: Reuse lookup fails in the poll
- **WHEN** the poll cannot look up a done summary of its pair
- **THEN** the poll is stored as changed and its summary is pending for the LLM

### Requirement: The same change reuses its summary
A changed poll whose pair (listing before, listing after) already has a done LLM summary for the same competitor SHALL get that text as its summary when it is stored, with no LLM call and nothing counted against the cap, also while the cap is reached.

#### Scenario: A repeated pair reuses the text
- **WHEN** the tagline of `acme-crm` went from A to B, that change got the LLM summary "Tagline now B", and later a poll goes from A to B again
- **THEN** the later poll's summary is done with "Tagline now B", marked as written by the LLM, and the day's call count is unchanged

#### Scenario: Reuse at the cap
- **WHEN** the cap is reached and a poll repeats a pair whose LLM summary is done
- **THEN** its summary is done with that text

#### Scenario: A waiting pair is not reused
- **WHEN** a poll repeats a pair whose first summary still waits for the LLM
- **THEN** the later poll's summary waits for its own LLM call

#### Scenario: No reuse across competitors
- **WHEN** `orbit-hr` goes between the same two listing texts that `acme-crm` has a done summary for
- **THEN** `orbit-hr`'s poll gets its own LLM call

#### Scenario: An unusable answer is not reused
- **WHEN** the first summary of a pair ended unusable and the pair repeats
- **THEN** the later poll waits for its own LLM call

## REMOVED Requirements

### Requirement: Code writes the exact changes
**Reason**: replaced by "Code writes the simple changes": a rename and a text going back to an earlier value now go to the LLM.
**Migration**: none.

### Requirement: Summaries never cost a poll
**Reason**: replaced by "A poll is never lost to its summary": classification no longer reads anything and cannot fail; the reuse lookup takes its place.
**Migration**: none.

### Requirement: Stored changes are summarized
**Reason**: the database is emptied when this change is deployed; every stored change is written with its pair and its kinds.
**Migration**: reset the database volume before deploying this change.

### Requirement: Earlier values come from kept polls
**Reason**: a text going back to an earlier value is no longer told apart by code; it is a new pair for the LLM, and its repeats reuse the summary.
**Migration**: none; such polls get an LLM summary.
