import { describe, expect, it } from 'vitest';
import { type Answer, type GeneratedListing, ListingGenerator } from './generator.js';

const ID = 'competitor-00007';
const DAY = 86_400;
const SECONDS = 1_800_000_000;
const clean = { failureRate: 0, partialRate: 0, delistedRate: 0 };

function bodyOf(answer: Answer): Record<string, unknown> {
  if (answer.kind !== 'listing') {
    throw new Error(`Expected a listing, got ${answer.kind}`);
  }
  return answer.body;
}

function changedFields(before: GeneratedListing, after: GeneratedListing): string[] {
  return (['title', 'tagline', 'description', 'price'] as const).filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
}

describe('ListingGenerator', () => {
  it('The same id and time give the same answer', () => {
    const generator = new ListingGenerator();

    expect(generator.answer(ID, 1_800_000_123)).toEqual(generator.answer(ID, 1_800_000_123));
  });

  it('A competitor changes once a day, give or take a quarter', () => {
    const generator = new ListingGenerator({ changesPerDay: 1 });

    const { period } = generator.timing(ID);

    expect(period).toBeGreaterThanOrEqual(0.75 * DAY);
    expect(period).toBeLessThanOrEqual(1.25 * DAY);
  });

  it.each([
    { version: 1, field: 'tagline' },
    { version: 2, field: 'description' },
    { version: 3, field: 'title' },
    { version: 4, field: 'price' },
  ])('Version $version moves only the $field', ({ version, field }) => {
    const generator = new ListingGenerator();

    const changed = changedFields(generator.listing(ID, version - 1), generator.listing(ID, version));

    expect(changed).toEqual([field]);
  });

  it('A version starts at the second startOf names', () => {
    const generator = new ListingGenerator();

    const start = generator.startOf(ID, 5);

    expect(generator.versionAt(ID, start - 1)).toBe(4);
    expect(generator.versionAt(ID, start)).toBe(5);
  });

  it('Different ids have different listings', () => {
    const generator = new ListingGenerator();

    const first = generator.listing('competitor-00001', 3);
    const second = generator.listing('competitor-00002', 3);

    expect(first.price).toEqual({ amount: 78, currency: 'USD', period: 'MONTH' });
    expect(second.price).toEqual({ amount: 18, currency: 'EUR', period: 'MONTH' });
  });

  it('Equal listings have the same hash', () => {
    const generator = new ListingGenerator();

    const first = generator.hashOf(generator.listing(ID, 3));
    const second = generator.hashOf(generator.listing(ID, 3));

    expect(first).toBe(second);
  });

  it('Two versions have different hashes', () => {
    const generator = new ListingGenerator();

    const first = generator.hashOf(generator.listing(ID, 3));
    const second = generator.hashOf(generator.listing(ID, 4));

    expect(first).not.toBe(second);
  });

  it('A listing carries noise fields when noise is on', () => {
    const generator = new ListingGenerator({ ...clean, noise: true });

    const answer = generator.answer(ID, 1_800_000_000);

    expect(answer).toMatchObject({ kind: 'listing', body: { id: ID, requestId: expect.any(String), viewerCount: expect.any(Number) } });
  });

  it('Noise carries the render time of the answer', () => {
    const generator = new ListingGenerator({ ...clean, noise: true });

    const body = bodyOf(generator.answer(ID, SECONDS));

    expect(body.renderedAt).toBe('2027-01-15T08:00:00.000Z');
  });

  it.each([
    { seconds: SECONDS, promoBanner: null },
    { seconds: SECONDS + 1, promoBanner: 'Spring sale: 20% off annual plans' },
    { seconds: SECONDS + 2, promoBanner: 'New: integrations marketplace' },
  ])('The promo banner at second $seconds is $promoBanner', ({ seconds, promoBanner }) => {
    const generator = new ListingGenerator({ ...clean, noise: true });

    const body = bodyOf(generator.answer(ID, seconds));

    expect(body.promoBanner).toBe(promoBanner);
  });

  it('Noise carries cache details', () => {
    const generator = new ListingGenerator({ ...clean, noise: true });

    const body = bodyOf(generator.answer(ID, SECONDS));

    expect(body.cache).toEqual({ hit: expect.any(Boolean), ageSeconds: expect.any(Number) });
  });

  it('A listing carries no noise fields when noise is off', () => {
    const generator = new ListingGenerator({ ...clean, noise: false });

    const answer = generator.answer(ID, 1_800_000_000);

    expect(answer).toMatchObject({ kind: 'listing' });
    expect(Object.keys(bodyOf(answer)).sort()).toEqual(['description', 'id', 'price', 'tagline', 'title']);
  });

  it('A price comes written out as currency code and per month', () => {
    const generator = new ListingGenerator({ ...clean, formatVariants: true });

    const body = bodyOf(generator.answer(ID, SECONDS));

    expect(body.price).toBe('EUR 52 per month');
  });

  it.each([
    { variant: 'padded with spaces', seconds: SECONDS + 11, text: '  Competitor 00007 description, revision 4237. Track leads & deals in one place. ' },
    { variant: 'with a trailing newline', seconds: SECONDS + 7, text: 'Competitor 00007 description, revision 4237. Track leads & deals in one place.\n' },
    { variant: 'with doubled spaces', seconds: SECONDS + 8, text: 'Competitor  00007  description,  revision  4237.  Track  leads  &  deals  in  one  place.' },
    { variant: 'with an escaped ampersand', seconds: SECONDS + 4, text: 'Competitor 00007 description, revision 4237. Track leads &amp; deals in one place.' },
    { variant: 'with a non-breaking space', seconds: SECONDS + 5, text: 'Competitor&nbsp;00007 description, revision 4237. Track leads & deals in one place.' },
  ])('A description comes $variant', ({ seconds, text }) => {
    const generator = new ListingGenerator({ ...clean });

    const body = bodyOf(generator.answer(ID, seconds));

    expect(body.description).toBe(text);
  });

  it('Text and price are plain when format variants are off', () => {
    const generator = new ListingGenerator({ ...clean, formatVariants: false });

    const body = bodyOf(generator.answer(ID, SECONDS + 11));

    expect(body.description).toBe('Competitor 00007 description, revision 4237. Track leads & deals in one place.');
    expect(body.price).toBe('€52/mo');
  });

  it.each([
    { seconds: SECONDS + 4, status: 500, body: '{"error":"internal_error"}' },
    { seconds: SECONDS + 1, status: 502, body: '<html><body><h1>502 Bad Gateway</h1></body></html>' },
    { seconds: SECONDS, status: 503, body: '{"error":"service_unavailable"}' },
  ])('A failure rate of one answers $status with its body', ({ seconds, status, body }) => {
    const generator = new ListingGenerator({ failureRate: 1, partialRate: 0, delistedRate: 0 });

    const answer = generator.answer(ID, seconds);

    expect(answer).toEqual({ kind: 'failure', status, body });
  });

  it.each([
    { damage: 'empty', seconds: SECONDS, field: 'title', value: '' },
    { damage: 'null', seconds: SECONDS + 1, field: 'price', value: null },
  ])('A partial rate of one leaves a field $damage', ({ seconds, field, value }) => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 1, delistedRate: 0, noise: false, formatVariants: false });

    const body = bodyOf(generator.answer(ID, seconds));

    expect(body[field]).toBe(value);
  });

  it('A partial rate of one can leave a field missing', () => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 1, delistedRate: 0, noise: false, formatVariants: false });

    const body = bodyOf(generator.answer(ID, SECONDS + 4));

    expect(Object.keys(body).sort()).toEqual(['description', 'id', 'price', 'tagline']);
  });

  it.each([SECONDS, SECONDS + 1, SECONDS + 2, SECONDS + 3, SECONDS + 4, SECONDS + 9])('A partial answer at second %i keeps the id', (seconds) => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 1, delistedRate: 0 });

    const body = bodyOf(generator.answer(ID, seconds));

    expect(body.id).toBe(ID);
  });

  it('A competitor listed in one hour is delisted from the start of the next', () => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 0, delistedRate: 0.5 });

    const lastSecondListed = generator.answer(ID, 1_800_028_799);
    const firstSecondDelisted = generator.answer(ID, 1_800_028_800);

    expect(lastSecondListed.kind).toBe('listing');
    expect(firstSecondDelisted).toEqual({ kind: 'not-listed' });
  });

  it('A delisted competitor stays delisted for the whole hour', () => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 0, delistedRate: 0.5 });

    const lastSecondOfHour = generator.answer(ID, 1_800_032_399);

    expect(lastSecondOfHour).toEqual({ kind: 'not-listed' });
  });

  it('A delisted rate of one answers not listed', () => {
    const generator = new ListingGenerator({ failureRate: 0, partialRate: 0, delistedRate: 1 });

    expect(generator.answer(ID, 1_800_000_000)).toEqual({ kind: 'not-listed' });
  });

  it('The hash of a listing is the one the server stores for it', () => {
    const generator = new ListingGenerator();
    const listing = {
      title: 'Acme',
      tagline: 'Tag',
      description: 'Desc',
      price: { amount: 10, currency: 'USD', period: 'MONTH' as const },
    };

    expect(generator.hashOf(listing)).toBe('a4f2b39a93a16b6db896221154e79627030512803d9b8ac4856456bef1fea8d9');
  });

  it.each([
    { seconds: SECONDS, price: 'EUR 52 per month' },
    { seconds: SECONDS + 2, price: '€52 / month' },
    { seconds: SECONDS + 5, price: '€52.00/mo' },
    { seconds: SECONDS + 11, price: '€52/mo' },
  ])('A price at second $seconds is written $price', ({ seconds, price }) => {
    const generator = new ListingGenerator({ ...clean });

    const body = bodyOf(generator.answer(ID, seconds));

    expect(body.price).toBe(price);
  });

  it('A competitor changes four times a day, give or take a quarter', () => {
    const generator = new ListingGenerator({ changesPerDay: 4 });

    expect(generator.timing(ID).period).toBe(26_552);
  });

  it.each([
    { index: 0, id: 'competitor-00001' },
    { index: 5999, id: 'competitor-06000' },
  ])('The competitor at index $index is $id', ({ index, id }) => {
    expect(new ListingGenerator().idOf(index)).toBe(id);
  });

  it('A delisted competitor is not listed even when every answer would fail', () => {
    const generator = new ListingGenerator({ delistedRate: 1, failureRate: 1, partialRate: 1 });

    expect(generator.answer(ID, SECONDS)).toEqual({ kind: 'not-listed' });
  });

  it('A failure wins over a partial answer', () => {
    const generator = new ListingGenerator({ delistedRate: 0, failureRate: 1, partialRate: 1 });

    expect(generator.answer(ID, SECONDS)).toEqual({ kind: 'failure', status: 503, body: '{"error":"service_unavailable"}' });
  });
});
