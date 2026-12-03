# Spec Delta

## MODIFIED Requirements

### Requirement: Competitor timeline view
The web app SHALL show a competitor's timeline at its own address, matching the layout and look of the "2 · Competitor timeline" board in `design/Timeline.dc.html` of the timeline-full-listing change and the "2 · Timeline states" board in `design/` (desktop only), with the summary line of each changed poll, the fields each poll's answer lacked, and the "Promo banners · last 24 h" row of the "Current listing" card as in `design/Timeline.dc.html` of the competitor-banners change, and without the other 24-hour parts and the timeline's promo banner rows.

#### Scenario: Header with the current price and its chart
- **WHEN** the user opens the timeline of `acme-crm`
- **THEN** the page shows the id, a link back to the list, the time tracked since, the last poll, the current price and a chart of its price history

#### Scenario: Polls newest first with times
- **WHEN** the timeline of `acme-crm` has polls
- **THEN** they are shown newest first, each with its time in the viewer's local time

#### Scenario: Unchanged polls show the newest listing
- **WHEN** three unchanged listed polls follow each other
- **THEN** the newest of them is shown with its time as a card marked "No change since previous poll" with its title, tagline, price, its description cut to two lines and "Summary not needed"

#### Scenario: Unchanged polls are folded
- **WHEN** three unchanged listed polls follow each other
- **THEN** below the card of the newest one a row "2 earlier polls, same listing" with the time range of those two opens to list each poll's time

#### Scenario: A kept field is named
- **WHEN** an unchanged listed poll's answer lacked the tagline and its listing has tagline `Sell more` kept from the poll before
- **THEN** its card shows the tagline `Sell more` marked as missing from the source's answer and kept from the previous poll

#### Scenario: A lacking field with no value is named
- **WHEN** a listed poll's answer lacked the tagline and its listing has none
- **THEN** its card marks the tagline as missing from the source's answer

#### Scenario: Lacking fields do not break the fold
- **WHEN** three unchanged listed polls follow each other and the middle one's answer lacked the tagline
- **THEN** they are folded as one run, and the opened row lists each poll's time with "tagline missing from the answer" on the middle one

#### Scenario: A single unchanged poll has no fold
- **WHEN** an unchanged listed poll stands between two changes
- **THEN** it is shown as its card and no "earlier polls" row

#### Scenario: A change shows before and after
- **WHEN** a poll changed the tagline and the price
- **THEN** it is shown marked as changed with each changed field before and after, removed and added words of a text marked

#### Scenario: A removal after lacking polls
- **WHEN** a changed poll lost its tagline because the configured number of listed polls in a row lacked it
- **THEN** its card shows the tagline before and removed, and marks it as missing from the source's answer

#### Scenario: A change shows the whole listing
- **WHEN** a listed poll changed only its tagline
- **THEN** its card also shows the title, price and description as plain values, and only the tagline is marked as changed

#### Scenario: Unchanged description is cut
- **WHEN** a change card shows a description that did not change
- **THEN** the description is cut to two lines with "Show full description", which shows it in full and becomes "Show less"

#### Scenario: A change to not listed
- **WHEN** a poll got `404` after a listed poll
- **THEN** its card shows the status before and after and says it has no listing fields because the source returned 404

#### Scenario: A change back to listed
- **WHEN** a listed poll follows a not-listed poll
- **THEN** its card shows the status before and after and every field of its listing

#### Scenario: A failed poll shows its reason
- **WHEN** a poll failed with reason `RATE_LIMITED`
- **THEN** it is shown as a failed poll with a text that explains that reason

#### Scenario: Not-listed polls
- **WHEN** a poll got `404`
- **THEN** it is shown as not found, and a run of them is folded into one row

#### Scenario: Changes only
- **WHEN** the user picks "Changes only"
- **THEN** only the changed polls are shown

#### Scenario: Older polls
- **WHEN** the user presses "Load older polls"
- **THEN** the next older polls are added below

#### Scenario: Timeline states
- **WHEN** the timeline is loading, has no polls yet, fails to load, or the id is not tracked
- **THEN** the page shows the matching state from the timeline states board

#### Scenario: Current listing card
- **WHEN** the last poll of `acme-crm` is listed and its tagline changed within the last 24 hours while its price got its value on Nov 27
- **THEN** a "Current listing" card above the chart shows "Live · as of" the last poll's time, the title, the tagline marked "Changed" with that time, the price with its amount, currency and period and "since Nov 27", and the description shortened with a toggle to show it in full

#### Scenario: Current listing when not listed
- **WHEN** the last three polls of `acme-crm` answered `404`
- **THEN** the card says the listing was not found since the first of them and for 3 polls in a row, and shows the last listing with its time

#### Scenario: Current listing when the last poll failed
- **WHEN** the last poll of `acme-crm` failed with reason `RATE_LIMITED`
- **THEN** the card says the last poll failed with a text that explains that reason, and shows the last listing with its time

#### Scenario: An LLM summary line
- **WHEN** a changed poll has an LLM summary
- **THEN** its row shows the summary text marked as written by AI

#### Scenario: A code summary line
- **WHEN** a changed poll is covered by code with the kinds `PRICE_CHANGED` and `TAGLINE_REMOVED`
- **THEN** its row shows one line per kind from the translation files, with the old and new price (amount, currency and period, or the price texts when one side was not read)

#### Scenario: A pending summary line
- **WHEN** a changed poll's summary is pending
- **THEN** its row says "Summary pending" next to the field diff

#### Scenario: Why there is no summary
- **WHEN** a changed poll's summary ended unavailable, unusable or at the cap
- **THEN** its row says "LLM unavailable", "LLM answer unusable" or "daily LLM limit reached" next to the full field diff

#### Scenario: Promo banners of the last 24 hours
- **WHEN** the "Current listing" card of `acme-crm` is shown and `acme-crm` has the banners `Webinar Thursday` and `Spring sale` seen within the last 24 hours, `Webinar Thursday` the newer
- **THEN** its "Promo banners · last 24 h" row lists `Webinar Thursday` then `Spring sale`, each with "last seen" and its time in the viewer's local time, and the note that banners are not counted as changes

#### Scenario: No promo banners
- **WHEN** the "Current listing" card of `acme-crm` is shown and `acme-crm` has no banner seen within the last 24 hours
- **THEN** its "Promo banners · last 24 h" row says "None"
