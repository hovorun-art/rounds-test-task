import { describe, expect, it } from 'vitest';
import { PricePointListSchema, SnapshotListQuerySchema, SnapshotSchema } from './snapshot.js';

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
  listing: aListing,
  failure: null,
  previous: null,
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

  it('A failed poll carries its reason', () => {
    const failed = { ...aSnapshot, outcome: 'FAILED', listing: null, failure: 'TIMEOUT' };

    expect(SnapshotSchema.parse(failed)).toEqual(failed);
  });

  it('A changed poll carries what was before', () => {
    const changed = { ...aSnapshot, changed: true, previous: { outcome: 'NOT_LISTED', listing: null } };

    expect(SnapshotSchema.parse(changed)).toEqual(changed);
  });

  it.each([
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
