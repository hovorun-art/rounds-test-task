import { describe, expect, it } from 'vitest';
import { Sha256ListingHasher } from './sha256-listing-hasher.js';

const aRequest = (price: { text?: string | null; amount: number | null; currency: string | null; period: string | null }) => ({
  title: 'Acme',
  tagline: 'Tag',
  description: 'Desc',
  price,
});

describe('Sha256ListingHasher', () => {
  it('hashes the fields with the parsed price when the price was read', () => {
    const hash = new Sha256ListingHasher().hash(aRequest({ text: '$10/mo', amount: 10, currency: 'USD', period: 'MONTH' }));

    expect(hash).toBe('a4f2b39a93a16b6db896221154e79627030512803d9b8ac4856456bef1fea8d9');
  });

  it('hashes the text of a price that could not be read', () => {
    const hash = new Sha256ListingHasher().hash(aRequest({ text: 'Contact sales', amount: null, currency: null, period: null }));

    expect(hash).toBe('2c8d7afbfd093e81a8643ef19a66c11c1c4306d14ed8998f98d3a432fc6783d5');
  });

  it('gives one hash to prices written differently but read the same', () => {
    const hasher = new Sha256ListingHasher();

    const short = hasher.hash(aRequest({ text: '$10/mo', amount: 10, currency: 'USD', period: 'MONTH' }));
    const words = hasher.hash(aRequest({ text: 'USD 10 per month', amount: 10, currency: 'USD', period: 'MONTH' }));

    expect(words).toBe(short);
  });
});
