import { describe, expect, it } from 'vitest';
import { CurrentListingSchema, PricePointListSchema, SnapshotListQuerySchema, SnapshotSchema } from './snapshot.js';

const aListing = {
  title: 'Acme CRM',
  tagline: null,
  description: null,
  price: { text: '$59/mo', amount: 59, currency: 'USD', period: 'MONTH' },
};

const aSnapshot = {
  id: '7',
  fetchedAt: '2026-12-01T10:00:00.000Z',
  outcome: 'LISTED',
  changed: false,
  title: 'Acme CRM',
  tagline: null,
  price: '$59/mo',
  description: null,
  listing: aListing,
  missing: [],
  failure: null,
  previous: null,
  summary: null,
  summarySource: null,
  summaryStatus: null,
  changes: null,
};

describe('SnapshotListQuerySchema', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('reads changed=%s as %s', (changed, expected) => {
    expect(SnapshotListQuerySchema.parse({ changed })).toEqual({ changed: expected });
  });

  it('reads an empty query as no filter', () => {
    expect(SnapshotListQuerySchema.parse({})).toEqual({});
  });

  it('keeps a UTC before time as given', () => {
    expect(SnapshotListQuerySchema.parse({ before: '2026-12-01T10:00:00.000Z' })).toEqual({
      before: '2026-12-01T10:00:00.000Z',
    });
  });

  it.each([
    ['before', 'yesterday'],
    ['before', '2026-12-01'],
    ['before', '2026-12-01T12:00:00+02:00'],
    ['before', ''],
    ['changed', 'TRUE'],
    ['changed', '1'],
    ['changed', 'yes'],
    ['changed', ''],
  ])('Invalid query is refused: %s=%s', (field, value) => {
    const result = SnapshotListQuerySchema.safeParse({ [field]: value });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[field]]);
  });
});

describe('SnapshotSchema', () => {
  it('A listed poll carries its listing', () => {
    expect(SnapshotSchema.parse(aSnapshot)).toEqual(aSnapshot);
  });

  it('accepts a listing whose fields are all absent', () => {
    const listing = {
      title: null,
      tagline: null,
      description: null,
      price: { text: null, amount: null, currency: null, period: null },
    };

    expect(SnapshotSchema.parse({ ...aSnapshot, listing }).listing).toEqual(listing);
  });

  it('A poll carries the fields its answer lacked', () => {
    const partial = { ...aSnapshot, missing: ['TITLE', 'TAGLINE', 'DESCRIPTION', 'PRICE'] };

    expect(SnapshotSchema.parse(partial)).toEqual(partial);
  });

  it('refuses a lacking field that is not a listing field', () => {
    const result = SnapshotSchema.safeParse({ ...aSnapshot, missing: ['PROMO_BANNER'] });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['missing', 0]]);
  });

  it('A failed poll carries its reason', () => {
    const failed = {
      ...aSnapshot,
      outcome: 'FAILED',
      title: null,
      price: null,
      listing: null,
      failure: 'TIMEOUT',
    };

    expect(SnapshotSchema.parse(failed)).toEqual(failed);
  });

  it('A changed poll carries what was before', () => {
    const changed = { ...aSnapshot, changed: true, previous: { outcome: 'NOT_LISTED', listing: null } };

    expect(SnapshotSchema.parse(changed)).toEqual(changed);
  });

  it('An LLM summary', () => {
    const summarized = { ...aSnapshot, changed: true, summary: 'The tagline now stresses speed.', summarySource: 'LLM', summaryStatus: 'DONE' };

    expect(SnapshotSchema.parse(summarized)).toEqual(summarized);
  });

  it('A code summary', () => {
    const summarized = {
      ...aSnapshot,
      changed: true,
      summary: 'Price changed from $49/mo to $59/mo. Tagline removed.',
      summarySource: 'CODE',
      summaryStatus: 'DONE',
      changes: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
    };

    expect(SnapshotSchema.parse(summarized)).toEqual(summarized);
  });

  it.each([['DELISTED'], ['BACK'], ['NOW_LISTED'], ['DESCRIPTION_REMOVED']])('A code summary of %s', (kind) => {
    const summarized = { ...aSnapshot, changed: true, summaryStatus: 'DONE', changes: [kind] };

    expect(SnapshotSchema.parse(summarized)).toEqual(summarized);
  });

  it.each([['RENAMED'], ['TAGLINE_REVERTED'], ['DESCRIPTION_REVERTED']])('A changed text is not a code kind: %s', (kind) => {
    const summarized = { ...aSnapshot, changed: true, summaryStatus: 'DONE', changes: [kind] };

    const result = SnapshotSchema.safeParse(summarized);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['changes', 0]]);
  });

  it('A changed poll carries its summary state', () => {
    const waiting = { ...aSnapshot, changed: true, summaryStatus: 'PENDING' };

    expect(SnapshotSchema.parse(waiting)).toEqual(waiting);
  });

  it.each([['UNUSABLE'], ['UNAVAILABLE'], ['CAP_REACHED']])('No summary and why: %s', (summaryStatus) => {
    const waiting = { ...aSnapshot, changed: true, summaryStatus };

    expect(SnapshotSchema.parse(waiting)).toEqual(waiting);
  });

  it.each([
    ['an unknown summary status', { summaryStatus: 'BROKEN' }, ['summaryStatus']],
    ['an unknown change kind', { changes: ['PRICE_DOUBLED'] }, ['changes', 0]],
    ['a poll without a summary', { summary: undefined }, ['summary']],
    ['a poll without a summary source', { summarySource: undefined }, ['summarySource']],
    ['an unknown summary source', { summarySource: 'RULE' }, ['summarySource']],
    ['a poll without its flat price', { price: undefined }, ['price']],
    ['a structured flat price', { price: aListing.price }, ['price']],
    ['a poll without a summary status', { summaryStatus: undefined }, ['summaryStatus']],
    ['a poll without its change kinds', { changes: undefined }, ['changes']],
    ['a poll without its missing fields', { missing: undefined }, ['missing']],
    ['null missing fields', { missing: null }, ['missing']],
    ['a previous poll that failed', { previous: { outcome: 'FAILED', listing: null } }, ['previous', 'outcome']],
    [
      'a weekly price',
      { listing: { ...aListing, price: { ...aListing.price, period: 'WEEK' } } },
      ['listing', 'price', 'period'],
    ],
    ['an unknown failure', { failure: 'BROKEN' }, ['failure']],
    ['a fetchedAt that is not UTC', { fetchedAt: '2026-12-01T12:00:00+02:00' }, ['fetchedAt']],
  ])('rejects %s', (_case, override, path) => {
    const result = SnapshotSchema.safeParse({ ...aSnapshot, ...override });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });
});

describe('PricePointListSchema', () => {
  it('accepts a point with no price, for a competitor not listed', () => {
    const points = [{ fetchedAt: '2026-12-01T10:00:00.000Z', price: null }];

    expect(PricePointListSchema.parse(points)).toEqual(points);
  });

  it.each([
    ['without a price', [{ fetchedAt: '2026-12-01T10:00:00.000Z' }], [0, 'price']],
    ['with a fetchedAt that is not UTC', [{ fetchedAt: '2026-12-01T12:00:00+02:00', price: null }], [0, 'fetchedAt']],
  ])('rejects a point %s', (_case, points, path) => {
    const result = PricePointListSchema.safeParse(points);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });
});

const aCurrentListing = {
  listing: aListing,
  listedAt: '2026-12-01T10:00:00.000Z',
  since: {
    title: '2026-11-20T10:00:00.000Z',
    tagline: '2026-12-01T03:00:00.000Z',
    description: '2026-11-20T10:00:00.000Z',
    price: '2026-11-27T10:00:00.000Z',
  },
  lastPoll: { fetchedAt: '2026-12-01T10:00:00.000Z', outcome: 'LISTED', failure: null },
  notListed: null,
};

describe('CurrentListingSchema', () => {
  it('accepts a listed competitor with the time of each field', () => {
    expect(CurrentListingSchema.parse(aCurrentListing)).toEqual(aCurrentListing);
  });

  it('accepts a competitor not listed now, with its run', () => {
    const notListed = {
      ...aCurrentListing,
      lastPoll: { fetchedAt: '2026-12-01T11:00:00.000Z', outcome: 'NOT_LISTED', failure: null },
      notListed: { since: '2026-12-01T10:30:00.000Z', polls: 3 },
    };

    expect(CurrentListingSchema.parse(notListed)).toEqual(notListed);
  });

  it('accepts a competitor never listed', () => {
    const neverListed = {
      listing: null,
      listedAt: null,
      since: { title: null, tagline: null, description: null, price: null },
      lastPoll: null,
      notListed: null,
    };

    expect(CurrentListingSchema.parse(neverListed)).toEqual(neverListed);
  });

  it('rejects a since time that is not UTC', () => {
    const since = { ...aCurrentListing.since, price: '2026-11-27T12:00:00+02:00' };

    const result = CurrentListingSchema.safeParse({ ...aCurrentListing, since });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['since', 'price']]);
  });
});
