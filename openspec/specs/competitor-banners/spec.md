# competitor-banners Specification

## Purpose
Keeps the promo banners each tracked competitor shows, apart from its listing, and serves the ones seen in the last 24 hours.

## Requirements

### Requirement: Keep the banner of a listed poll
When a poll is stored as listed, the server SHALL keep the answer's `promoBanner`, normalized like the listing text (HTML entities decoded, whitespace collapsed, trimmed), as a banner of the competitor with the poll's start as its last-seen time, one banner per competitor and text, and SHALL keep nothing for a banner that is not a string or is blank.

#### Scenario: A new banner is kept
- **WHEN** a listed poll of `acme-crm` that started at 10:00 answers `promoBanner` `Spring sale`
- **THEN** `acme-crm` has the banner `Spring sale` last seen at 10:00

#### Scenario: A banner seen again moves its last-seen time
- **WHEN** `acme-crm` has the banner `Spring sale` last seen at 10:00 and a listed poll that started at 10:05 answers it again
- **THEN** `acme-crm` has one banner `Spring sale`, last seen at 10:05

#### Scenario: A banner is normalized
- **WHEN** a listed poll answers `promoBanner` `  Spring &amp;  Summer sale `
- **THEN** the competitor has the banner `Spring & Summer sale`

#### Scenario: No banner
- **WHEN** a listed poll answers `promoBanner` `null`, `""`, only spaces, or a number
- **THEN** no banner is kept or moved

#### Scenario: A late poll keeps the newer sighting
- **WHEN** `acme-crm` has the banner `Spring sale` last seen at 10:05 and a poll that started at 10:00 is stored as listed later with the same banner
- **THEN** the banner stays last seen at 10:05

#### Scenario: Two polls add the same new banner at once
- **WHEN** two listed polls of `acme-crm` add the new banner `Spring sale` at the same time
- **THEN** `acme-crm` has one banner `Spring sale`, last seen at the later poll's start, and both polls are stored

#### Scenario: Banners of other answers are not kept
- **WHEN** a poll answers `404`, fails, or was already finished by the stuck-poll sweep when its listed answer arrives
- **THEN** no banner is kept or moved

#### Scenario: A failed banner write leaves the poll stored
- **WHEN** the banner of a listed poll cannot be written
- **THEN** the failure is logged and the poll is stored as listed as usual

#### Scenario: A banner is not a change
- **WHEN** two listed answers of `acme-crm` differ only in `promoBanner`
- **THEN** the second poll is not changed, gets no summary, no LLM call is made, and both banners are kept

### Requirement: Banners of the last 24 hours
`GET /api/competitors/:id/banners` SHALL answer `200` for a tracked competitor with `[{ "text", "lastSeenAt" }]` of every banner last seen within the last 24 hours, newest `lastSeenAt` first, and `404` with code `NOT_FOUND` for an id not tracked now.

#### Scenario: Banners newest first
- **WHEN** `acme-crm` has the banners `Spring sale` last seen 1 hour ago and `Webinar Thursday` last seen 5 minutes ago
- **THEN** the answer is `Webinar Thursday` then `Spring sale`, each with its `lastSeenAt` as an ISO 8601 UTC time

#### Scenario: Older banners are left out
- **WHEN** `acme-crm` has the banner `Black Friday` last seen 25 hours ago
- **THEN** the answer does not hold `Black Friday`

#### Scenario: No banners
- **WHEN** `acme-crm` has no banner seen within the last 24 hours
- **THEN** the answer is `200` with `[]`

#### Scenario: Banners of another competitor are left out
- **WHEN** `orbit-hr` has the banner `Spring sale` seen 5 minutes ago and `acme-crm` has none
- **THEN** the answer for `acme-crm` is `[]`

#### Scenario: Banners of an id not tracked
- **WHEN** a client asks for the banners of an id not tracked now
- **THEN** the answer is `404` with code `NOT_FOUND`
