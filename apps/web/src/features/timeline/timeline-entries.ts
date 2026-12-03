import type { Listing, Price, Snapshot } from '@competitor-pulse/contracts';
import { type DiffSegment, diffWords } from './word-diff';

/** What the timeline shows for one poll or for a run of them. */
export type TimelineEntry =
  | { kind: 'change' | 'failed'; snapshot: Snapshot }
  | { kind: 'run'; notListed: boolean; snapshots: Snapshot[] };

export type FieldChange =
  | { field: 'title' | 'tagline' | 'description'; segments: DiffSegment[] }
  | { field: 'price' | 'status'; before: string | null; after: string | null };

/** A field of a change card: a change, or the value the poll found when it did not change. */
export type CardField = FieldChange | { field: ListingField; value: string | null };

export type ListingField = 'title' | 'tagline' | 'price' | 'description';

const TEXT_FIELDS = ['title', 'tagline', 'description'] as const;
const LISTING_FIELDS: ListingField[] = ['title', 'tagline', 'price', 'description'];

/** The same price however it is written; the text counts only when there is no amount (like the server's hash). */
function samePrice(a: Price, b: Price): boolean {
  if (a.amount === null || b.amount === null) return a.amount === b.amount && a.text === b.text;
  return a.amount === b.amount && a.currency === b.currency && a.period === b.period;
}

/** Changed and failed polls stand alone; the unchanged ones around each other fold into a run. */
export function buildEntries(snapshots: Snapshot[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.changed) {
      entries.push({ kind: 'change', snapshot });
    } else if (snapshot.outcome === 'FAILED') {
      entries.push({ kind: 'failed', snapshot });
    } else {
      const notListed = snapshot.outcome === 'NOT_LISTED';
      const last = entries.at(-1);
      if (last?.kind === 'run' && last.notListed === notListed) last.snapshots.push(snapshot);
      else entries.push({ kind: 'run', notListed, snapshots: [snapshot] });
    }
  }
  return entries;
}

/** The fields of a changed poll that differ from the listing before it. */
export function changedFields({ listing, previous, outcome }: Snapshot): FieldChange[] {
  const fields: FieldChange[] = [];
  if (previous && previous.outcome !== outcome) {
    fields.push({ field: 'status', before: previous.outcome, after: outcome });
  }
  if (listing && previous?.listing) {
    for (const field of TEXT_FIELDS) {
      if (listing[field] !== previous.listing[field]) {
        fields.push({ field, segments: diffWords(previous.listing[field] ?? '', listing[field] ?? '') });
      }
    }
    if (!samePrice(listing.price, previous.listing.price)) {
      fields.push({ field: 'price', before: previous.listing.price.text, after: listing.price.text });
    }
  }
  return fields;
}

/** Every field a changed poll's card shows: the status change, then each field of its listing, changed or not. */
export function cardFields(snapshot: Snapshot): CardField[] {
  const changes = changedFields(snapshot);
  const status = changes.filter((change) => change.field === 'status');
  const { listing } = snapshot;
  if (!listing) return status;
  return [
    ...status,
    ...LISTING_FIELDS.map(
      (field) => changes.find((change) => change.field === field) ?? { field, value: fieldValue(listing, field) },
    ),
  ];
}

/** The text a listing shows for a field: the price by its text. */
export function fieldValue(listing: Listing, field: ListingField): string | null {
  return field === 'price' ? listing.price.text : listing[field];
}
