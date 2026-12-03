# Brief: competitor-banners

Kind: flow

## Product

Goal: a product manager sees which promo banners a competitor ran in the last 24 hours, without a banner ever counting as a listing change.

Behaviour:
- Each listed poll keeps the `promoBanner` of the answer as a banner of the competitor, with when it was last seen.
- The timeline's "Current listing" card gets a "Promo banners · last 24 h" row, as in the design canvas: every banner seen in the last 24 hours, newest first, each with when it was last seen, and the note that banners are not counted as changes; "None" when there is none.
- A banner never makes a poll changed, never writes a summary and never calls the LLM.
- The midnight partition job deletes the banners last seen before the retention start (90 days).

Not doing:
- Banners on the competitor list; a banner history or "only the banner changed" rows on the timeline.
- Banners in the listing, its hash or `listing_states`; any column on `snapshots`.

## Database

```prisma
model Competitor {
  // ...existing fields
  banners   Banner[]
}

/// A promo banner a competitor showed; one row per distinct text.
model Banner {
  id           Int        @id @default(autoincrement())
  competitorId String     @map("competitor_id")
  competitor   Competitor @relation(fields: [competitorId], references: [id], onDelete: Restrict)
  /// Normalized like listing text: HTML decoded, spaces collapsed, trimmed.
  text         String
  /// The start of the last listed poll whose answer showed it.
  lastSeenAt   DateTime   @map("last_seen_at")
  createdAt    DateTime   @default(now()) @map("created_at")
  updatedAt    DateTime   @updatedAt @map("updated_at")
  deletedAt    DateTime?  @map("deleted_at")

  @@unique([competitorId, text])
  @@map("banners")
}
```
Migration: new table only.

## Data flow

### A listed poll keeps the banner its answer showed

```mermaid
flowchart LR
  poller["Poller"] -- "listed answer with promoBanner" --> p(("Mark the banner seen"))
  p -- "1. move last seen to the poll start (lastSeenAt)" --> banners[("banners")]
  p -- "2. add the banner (+banners row) only when its text is new" --> banners
```
Its own write right after the poll is stored as listed (not when the stuck-poll sweep finished it first), outside the poll's transaction; a failure is logged and the poll stays as stored. A null or blank banner writes nothing; a newer sighting already on the row leaves it as is.

### The user opens a competitor's timeline

```mermaid
flowchart LR
  user["User"] -- "competitor id" --> p(("Read the banners of the last 24 hours"))
  banners[("banners")] -- "rows last seen within 24 hours" --> p
```

### The midnight job deletes old banners

```mermaid
flowchart LR
  job["Partition job"] -- "retention start" --> p(("Delete the banners not seen within the retention"))
  p -- "1. delete (banners rows last seen before it)" --> banners[("banners")]
```

States: none.
Lost: the earlier sightings of a banner (only the last one is kept; nothing reads the others); a banner not seen within the retention, hard-deleted like the polls of an expired day; the sighting of a poll whose banner write failed (logged) or that a server stop cut between the two writes (not logged): that banner may be missing from the card until a later poll sees it again - a banner is secondary and never holds up a poll.

## Technical

New: `GET /api/competitors/:id/banners` → `[{ text, lastSeenAt }]` (a `BannerList` contract), a `banners` feature (`BannerService`, `BannerRepository`) that the poll calls through its port; the partitions adapter also hard-deletes old banners, so `backend.md`'s exception for hard deletes is widened to `banners` in this change.
Risks: one more write per listed poll (about 430 thousand a day at full rate) - one update by the unique key, a create only for a new text. The update only moves `lastSeenAt` forward (`lastSeenAt < poll start` in its filter), so a late poll never hides a newer sighting. The midnight delete re-checks `last_seen_at` on the row it deletes, as the listing-state cleanup does, so a banner marked meanwhile is kept.
Capabilities: `competitor-banners` (new), `competitor-timeline` (modified: the card's banner row), `listing-polling` (modified: `promoBanner` is no longer ignored, the midnight run also deletes old banners)

## To confirm


