import type { Price, PricePoint } from '@competitor-pulse/contracts';
import { describe, expect, it } from 'vitest';
import { formatDelta, priceDelta } from './price-delta';

function aPoint(fetchedAt: string, amount: number | null): PricePoint {
  const price: Price | null = amount === null ? null : { text: `$${amount}/mo`, amount, currency: 'USD', period: 'MONTH' };
  return { fetchedAt, price };
}

describe('priceDelta', () => {
  it('is the rise of the current price over the one before, since the day it started', () => {
    const delta = priceDelta([aPoint('2026-09-02T09:00:00.000Z', 39), aPoint('2026-10-14T09:00:00.000Z', 49), aPoint('2026-11-27T09:00:00.000Z', 59)]);

    expect(delta).toEqual({ amount: 10, currency: 'USD', since: '2026-11-27T09:00:00.000Z' });
  });

  it('is negative when the price fell', () => {
    const delta = priceDelta([aPoint('2026-10-14T09:00:00.000Z', 49), aPoint('2026-11-27T09:00:00.000Z', 39)]);

    expect(delta?.amount).toBe(-10);
  });

  it('compares with the last listed price when the listing was gone in between', () => {
    const delta = priceDelta([aPoint('2026-10-14T09:00:00.000Z', 49), aPoint('2026-11-03T09:00:00.000Z', null), aPoint('2026-11-05T09:00:00.000Z', 59)]);

    expect(delta?.amount).toBe(10);
  });

  it('is null for a single price point', () => {
    expect(priceDelta([aPoint('2026-10-14T09:00:00.000Z', 49)])).toBeNull();
  });

  it('is null when the price is the same after a gap', () => {
    expect(priceDelta([aPoint('2026-10-14T09:00:00.000Z', 49), aPoint('2026-11-03T09:00:00.000Z', null), aPoint('2026-11-05T09:00:00.000Z', 49)])).toBeNull();
  });

  it('is null when the listing is not listed now', () => {
    expect(priceDelta([aPoint('2026-10-14T09:00:00.000Z', 49), aPoint('2026-11-03T09:00:00.000Z', null)])).toBeNull();
  });

  it('is null for no points', () => {
    expect(priceDelta([])).toBeNull();
  });
});

describe('formatDelta', () => {
  it.each([
    [{ amount: 10, currency: 'USD' }, '+$10'],
    [{ amount: -10, currency: 'USD' }, '-$10'],
    [{ amount: 2.5, currency: 'USD' }, '+$2.50'],
    [{ amount: 10, currency: null }, '+10'],
  ])('writes %o as %s', (delta, expected) => {
    expect(formatDelta(delta)).toBe(expected);
  });
});
