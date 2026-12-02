import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type Answer, ListingGenerator } from './generator.js';

const ID = 'competitor-00007';
const DAY = 86_400;
const clean = { failureRate: 0, partialRate: 0, delistedRate: 0 };

function bodyOf(answer: Answer): Record<string, unknown> {
  if (answer.kind !== 'listing') {
    throw new Error(`Expected a listing, got ${answer.kind}`);
  }
  return answer.body;
}

function versionChanges(generator: ListingGenerator, days: number): number {
  let changes = 0;
  for (let day = 0; day < days; day += 1) {
    changes += generator.versionAt(ID, (day + 1) * DAY) - generator.versionAt(ID, day * DAY);
  }
  return changes;
}

describe('ListingGenerator', () => {
  it('The same id and time give the same answer', () => {
    const generator = new ListingGenerator();

    expect(generator.answer(ID, 1_800_000_123)).toEqual(generator.answer(ID, 1_800_000_123));
  });

  it('A competitor changes about once a day', () => {
    const generator = new ListingGenerator({ changesPerDay: 1 });

    const changes = versionChanges(generator, 100);

    expect(changes).toBeGreaterThanOrEqual(80);
    expect(changes).toBeLessThanOrEqual(135);
  });

  it('Each change moves exactly one of price, tagline, description or title', () => {
    const generator = new ListingGenerator();

    const before = generator.listing(ID, 1000);
    const after = generator.listing(ID, 1001);

    const differing = (['title', 'tagline', 'description', 'price'] as const).filter(
      (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
    );
    expect(differing).toHaveLength(1);
  });

  it('A listing carries noise fields when noise is on', () => {
    const generator = new ListingGenerator({ ...clean, noise: true });

    const answer = generator.answer(ID, 1_800_000_000);

    expect(answer).toMatchObject({ kind: 'listing', body: { id: ID, requestId: expect.any(String), viewerCount: expect.any(Number) } });
  });

  it('A listing carries no noise fields when noise is off', () => {
    const generator = new ListingGenerator({ ...clean, noise: false });

    const answer = generator.answer(ID, 1_800_000_000);

    expect(answer).toMatchObject({ kind: 'listing' });
    expect(Object.keys(bodyOf(answer)).sort()).toEqual(['description', 'id', 'price', 'tagline', 'title']);
  });

  it('The same price comes in different formats', () => {
    const generator = new ListingGenerator({ ...clean, formatVariants: true });

    const prices = new Set(
      Array.from({ length: 60 }, (_, second) => bodyOf(generator.answer(ID, 1_800_000_000 + second)).price),
    );

    expect(prices.size).toBeGreaterThan(1);
  });

  it('A failure rate of one fails every answer with a server error status', () => {
    const generator = new ListingGenerator({ failureRate: 1, partialRate: 0, delistedRate: 0 });

    const answer = generator.answer(ID, 1_800_000_000);

    expect(answer).toMatchObject({ kind: 'failure', status: expect.any(Number) });
    expect((answer as { status: number }).status).toBeGreaterThanOrEqual(500);
  });

  it('A partial rate of one leaves one listing field missing, empty or null', () => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 1, delistedRate: 0, noise: false, formatVariants: false });

    const body = bodyOf(generator.answer(ID, 1_800_000_000));

    const damaged = ['title', 'tagline', 'price', 'description'].filter((field) => !body[field]);
    expect(damaged).toHaveLength(1);
  });

  it('A delisted rate of one answers not listed', () => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 0, delistedRate: 1 });

    expect(generator.answer(ID, 1_800_000_000)).toEqual({ kind: 'not-listed' });
  });

  it('The hash is the sha256 of the compared fields the server hashes', () => {
    const generator = new ListingGenerator();
    const listing = {
      title: 'Acme',
      tagline: 'Tag',
      description: 'Desc',
      price: { amount: 10, currency: 'USD', period: 'MONTH' as const },
    };

    const hash = generator.hashOf(listing);

    const expected = createHash('sha256')
      .update('["Acme","Tag","Desc",{"amount":10,"currency":"USD","period":"MONTH"}]')
      .digest('hex');
    expect(hash).toBe(expected);
  });
});
