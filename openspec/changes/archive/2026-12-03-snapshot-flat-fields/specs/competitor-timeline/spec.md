# Spec Delta

## MODIFIED Requirements

### Requirement: List the polls of a competitor
`GET /api/competitors/:id/snapshots` SHALL answer `200` with the kept finished polls of a tracked competitor, newest first, one page at a time with older pages through `before` (a finish time), each as `{ "id", "fetchedAt", "outcome", "changed", "title", "tagline", "price", "description", "listing", "missing", "failure", "previous", "summary", "summarySource", "summaryStatus", "changes" }`, and `404` with code `NOT_FOUND` for an id not tracked now.

#### Scenario: Polls newest first
- **WHEN** `acme-crm` has three finished polls
- **THEN** the answer lists them newest `fetchedAt` first, each with `fetchedAt` as an ISO 8601 UTC time

#### Scenario: A listed poll carries its listing
- **WHEN** a poll of `acme-crm` got a listing
- **THEN** it has `outcome` `LISTED` and `listing` with `title`, `tagline`, `description` and `price` (`text`, `amount`, `currency`, `period`), each `null` when absent

#### Scenario: Flat listing fields
- **WHEN** a poll of `acme-crm` got a listing with price text `$29/mo`
- **THEN** its top-level `title`, `tagline` and `description` equal those of `listing`, and its `price` is `$29/mo`

#### Scenario: Flat fields without a listing
- **WHEN** a poll of `acme-crm` failed or got `404`
- **THEN** its `title`, `tagline`, `price` and `description` are `null`

#### Scenario: A listed poll carries what its answer lacked
- **WHEN** a poll of `acme-crm` got a listing with no `tagline`, and the poll before had tagline `Sell more`
- **THEN** it has `missing` `["TAGLINE"]` and `listing` with tagline `Sell more`, and a poll whose answer lacked nothing has `missing` `[]`

#### Scenario: A failed poll carries its reason
- **WHEN** a poll of `acme-crm` failed by timeout
- **THEN** it has `outcome` `FAILED`, `failure` `TIMEOUT`, `listing` `null` and `changed` `false`

#### Scenario: A not-listed poll
- **WHEN** a poll of `acme-crm` got `404`
- **THEN** it has `outcome` `NOT_LISTED`, `listing` `null` and `failure` `null`

#### Scenario: A poll in progress is not listed
- **WHEN** a poll of `acme-crm` is still waiting for the source
- **THEN** the answer does not hold it

#### Scenario: A changed poll carries what was before
- **WHEN** a poll of `acme-crm` changed its price from `$49/mo` to `$59/mo`
- **THEN** its `previous` holds the outcome and listing of the last listed or not-listed poll before it, with price text `$49/mo`

#### Scenario: Older pages
- **WHEN** `acme-crm` has more polls than one page and the client sends `before` set to the `fetchedAt` of the last poll on the page
- **THEN** the answer holds the next older polls, none of the first page

#### Scenario: Only changed polls
- **WHEN** the client sends `changed=true`
- **THEN** the answer holds only the changed polls, newest first

#### Scenario: Timeline of an id not tracked
- **WHEN** a client asks for the polls of an id never added, or removed
- **THEN** the answer is `404` with code `NOT_FOUND`

#### Scenario: History comes back with the id
- **WHEN** `acme-crm` was polled, removed and added again within the retention
- **THEN** its kept polls from before the removal are listed

#### Scenario: Invalid query is refused
- **WHEN** `before` is not an ISO 8601 time or `changed` is neither `true` nor `false`
- **THEN** the answer is `400` with code `VALIDATION_FAILED`

#### Scenario: A changed poll carries its summary state
- **WHEN** a poll of `acme-crm` changed and waits for the LLM
- **THEN** it has `summaryStatus` `PENDING`, `summary` `null`, `summarySource` `null` and `changes` `null`

#### Scenario: An LLM summary
- **WHEN** the LLM wrote the summary of a changed poll
- **THEN** it has `summaryStatus` `DONE`, `summary` the written text, `summarySource` `LLM` and `changes` `null`

#### Scenario: A code summary
- **WHEN** code covers a changed poll that changed its price and lost its tagline
- **THEN** it has `summaryStatus` `DONE`, `summary` `Price changed from $49/mo to $59/mo. Tagline removed.`, `summarySource` `CODE` and `changes` `["PRICE_CHANGED", "TAGLINE_REMOVED"]`, the kinds stored when the poll was stored

#### Scenario: A reused summary
- **WHEN** a changed poll reused the LLM summary of the same pair
- **THEN** it has `summaryStatus` `DONE`, `summary` that text, `summarySource` `LLM` and `changes` `null`

#### Scenario: No summary and why
- **WHEN** a changed poll's summary ended unusable, unavailable or at the cap
- **THEN** it has `summaryStatus` `UNUSABLE`, `UNAVAILABLE` or `CAP_REACHED`, and `summary` and `summarySource` `null`

#### Scenario: An unchanged poll has no summary state
- **WHEN** a poll of `acme-crm` did not change
- **THEN** it has `summary`, `summarySource`, `summaryStatus` and `changes` `null`

#### Scenario: Expired polls are not listed
- **WHEN** some polls of `acme-crm` are older than the retention and were deleted
- **THEN** the oldest page ends at its oldest kept poll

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
- **THEN** its row shows the summary text marked as written by AI, since its `summarySource` is `LLM`

#### Scenario: A code summary line
- **WHEN** a changed poll has `summary` `Price changed from $49/mo to $59/mo. Tagline removed.` with `summarySource` `CODE`
- **THEN** its row shows that text as it comes, without the AI mark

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
