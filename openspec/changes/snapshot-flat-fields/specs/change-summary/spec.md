# Spec Delta

## ADDED Requirements

### Requirement: Code summary text
A changed poll whose summary code wrote SHALL show as its summary English text from the server's translation file, one sentence per stored kind in the stored order, joined by a space, the price sentence naming the price text of the listing compared with and of the listing found, and "no price" for a side without a text.

#### Scenario: Price change text
- **WHEN** a poll of `acme-crm` changes only its price from `$39/mo` to `$29/mo`
- **THEN** its summary is `Price changed from $39/mo to $29/mo.`

#### Scenario: Several kinds in order
- **WHEN** a poll of `acme-crm` changes its price from `$49/mo` to `$59/mo` and loses its tagline
- **THEN** its summary is `Price changed from $49/mo to $59/mo. Tagline removed.`

#### Scenario: One sentence per kind
- **WHEN** code wrote the kind `DELISTED`, `BACK`, `NOW_LISTED`, `TAGLINE_REMOVED` or `DESCRIPTION_REMOVED`
- **THEN** the summary is `No longer listed (404).`, `Listed again.`, `Now listed.`, `Tagline removed.` or `Description removed.`

#### Scenario: Listed again with a new price
- **WHEN** `acme-crm` was listed at `$49/mo`, then not listed, then listed again at `$59/mo`
- **THEN** the summary of that poll is `Listed again. Price changed from $49/mo to $59/mo.`

#### Scenario: A price without text
- **WHEN** a poll of `acme-crm` changes its price from a listing with no price text to `$29/mo`
- **THEN** its summary is `Price changed from no price to $29/mo.`
