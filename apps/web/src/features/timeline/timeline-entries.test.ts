import type { Listing, Snapshot } from '@competitor-pulse/contracts';
import { describe, expect, it } from 'vitest';
import { buildEntries, changedFields } from './timeline-entries';

const NO_PRICE = { text: null, amount: null, currency: null, period: null };

function aListing(overrides: Partial<Listing> = {}): Listing {
  return {
    title: 'Acme CRM',
    tagline: 'Simple CRM',
    description: 'Track deals.',
    price: { text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' },
    ...overrides,
  };
}

function aPoll(id: string, overrides: Partial<Snapshot> = {}): Snapshot {
  return { id, fetchedAt: '2026-03-05T10:00:00.000Z', outcome: 'LISTED', changed: false, listing: aListing(), failure: null, previous: null, summary: null, summaryStatus: null, changes: null, ...overrides };
}

const aChangedPoll = (id: string) => aPoll(id, { changed: true });
const aFailedPoll = (id: string) => aPoll(id, { outcome: 'FAILED', listing: null, failure: 'TIMEOUT' });
const aNotListedPoll = (id: string) => aPoll(id, { outcome: 'NOT_LISTED', listing: null });

/** A single entry shows as its poll id, a run as the list of its poll ids. */
function idsOf(entries: ReturnType<typeof buildEntries>): (string | string[])[] {
  return entries.map((entry) => (entry.kind === 'run' ? entry.snapshots.map((poll) => poll.id) : entry.snapshot.id));
}

describe('buildEntries', () => {
  it('folds unchanged polls next to each other into one run', () => {
    expect(idsOf(buildEntries([aPoll('a'), aPoll('b'), aPoll('c')]))).toEqual([['a', 'b', 'c']]);
  });

  it('splits a run in two at a changed poll', () => {
    expect(idsOf(buildEntries([aPoll('a'), aChangedPoll('b'), aPoll('c')]))).toEqual([['a'], 'b', ['c']]);
  });

  it('splits a run in two at a failed poll', () => {
    expect(idsOf(buildEntries([aPoll('a'), aFailedPoll('b'), aPoll('c')]))).toEqual([['a'], 'b', ['c']]);
  });

  it('keeps a run of listed polls and a run of not-listed polls next to each other apart', () => {
    const entries = buildEntries([aPoll('a'), aNotListedPoll('b'), aNotListedPoll('c')]);

    expect(entries).toMatchObject([
      { kind: 'run', notListed: false },
      { kind: 'run', notListed: true },
    ]);
    expect(idsOf(entries)).toEqual([['a'], ['b', 'c']]);
  });

  it('gives no entries for no polls', () => {
    expect(buildEntries([])).toEqual([]);
  });
});

describe('changedFields', () => {
  it('gives a status field when the listing was delisted', () => {
    const poll = aPoll('a', { changed: true, outcome: 'NOT_LISTED', listing: null, previous: { outcome: 'LISTED', listing: aListing() } });

    expect(changedFields(poll)).toEqual([{ field: 'status', before: 'LISTED', after: 'NOT_LISTED' }]);
  });

  it('gives a status field when the listing is back', () => {
    const poll = aPoll('a', { changed: true, previous: { outcome: 'NOT_LISTED', listing: null } });

    expect(changedFields(poll)).toEqual([{ field: 'status', before: 'NOT_LISTED', after: 'LISTED' }]);
  });

  it('leaves out a field that did not change', () => {
    const poll = aPoll('a', {
      changed: true,
      listing: aListing({ tagline: 'Simple CRM for every team' }),
      previous: { outcome: 'LISTED', listing: aListing() },
    });

    expect(changedFields(poll).map((change) => change.field)).toEqual(['tagline']);
  });

  it('shows a price that went away as a before with no after', () => {
    const poll = aPoll('a', { changed: true, listing: aListing({ price: NO_PRICE }), previous: { outcome: 'LISTED', listing: aListing() } });

    expect(changedFields(poll)).toEqual([{ field: 'price', before: '$49/mo', after: null }]);
  });

  it('shows a price that appeared as no before and an after', () => {
    const poll = aPoll('a', { changed: true, previous: { outcome: 'LISTED', listing: aListing({ price: NO_PRICE }) } });

    expect(changedFields(poll)).toEqual([{ field: 'price', before: null, after: '$49/mo' }]);
  });

  it('gives no price field when the price is the same but written differently', () => {
    const poll = aPoll('a', {
      changed: true,
      listing: aListing({ price: { text: '$49 / month', amount: 49, currency: 'USD', period: 'MONTH' } }),
      previous: { outcome: 'LISTED', listing: aListing() },
    });

    expect(changedFields(poll)).toEqual([]);
  });

  it('gives a price field when the amount changed', () => {
    const poll = aPoll('a', {
      changed: true,
      listing: aListing({ price: { text: '$59/mo', amount: 59, currency: 'USD', period: 'MONTH' } }),
      previous: { outcome: 'LISTED', listing: aListing() },
    });

    expect(changedFields(poll)).toEqual([{ field: 'price', before: '$49/mo', after: '$59/mo' }]);
  });

  it('gives a price field when only the period changed', () => {
    const poll = aPoll('a', {
      changed: true,
      listing: aListing({ price: { text: '$49/yr', amount: 49, currency: 'USD', period: 'YEAR' } }),
      previous: { outcome: 'LISTED', listing: aListing() },
    });

    expect(changedFields(poll)).toEqual([{ field: 'price', before: '$49/mo', after: '$49/yr' }]);
  });

  it('compares the text of a price that has no amount', () => {
    const before = aListing({ price: { text: 'Contact us', amount: null, currency: null, period: null } });
    const after = aListing({ price: { text: 'Call us', amount: null, currency: null, period: null } });
    const poll = aPoll('a', { changed: true, listing: after, previous: { outcome: 'LISTED', listing: before } });

    expect(changedFields(poll)).toEqual([{ field: 'price', before: 'Contact us', after: 'Call us' }]);
  });

  it('gives no fields for a poll with nothing before it', () => {
    expect(changedFields(aPoll('a'))).toEqual([]);
  });
});
