import type { Listing } from '@competitor-pulse/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { ChangeClassifierImpl } from './change-classifier.impl.js';

type ListingFields = Partial<Omit<Listing, 'price'>> & {
  price?: Partial<Listing['price']>;
};

const aListing = (fields: ListingFields = {}): Listing => ({
  title: 'Acme CRM',
  tagline: 'Simple CRM',
  description: 'Track leads',
  ...fields,
  price: {
    text: '$49/mo',
    amount: 49,
    currency: 'USD',
    period: 'MONTH',
    ...fields.price,
  },
});

const listedBefore = (listing: Listing) => ({
  outcome: 'LISTED' as const,
  listing,
});
const notListedBefore = { outcome: 'NOT_LISTED' as const, listing: null };

describe('ChangeClassifierImpl', () => {
  let classifier: ChangeClassifierImpl;

  beforeEach(() => {
    classifier = new ChangeClassifierImpl();
  });

  it('Price change by code', () => {
    const before = aListing();
    const after = aListing({ price: { text: '$59/mo', amount: 59 } });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it('Rename by code', () => {
    const before = aListing();
    const after = aListing({ title: 'Acme CRM Pro' });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['RENAMED'] });
  });

  it('Delisting by code', () => {
    const before = aListing();

    const result = classifier.classify({
      listing: null,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['DELISTED'] });
  });

  it('Return by code', () => {
    const last = aListing();

    const result = classifier.classify({
      listing: aListing(),
      previous: notListedBefore,
      lastListed: last,
      earlier: [last],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK'] });
  });

  it('First listing by code', () => {
    const result = classifier.classify({
      listing: aListing(),
      previous: notListedBefore,
      lastListed: null,
      earlier: [],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['NOW_LISTED'] });
  });

  it('A/B flip by code', () => {
    const a = aListing({ tagline: 'A' });
    const b = aListing({ tagline: 'B' });

    const result = classifier.classify({
      listing: a,
      previous: listedBefore(b),
      lastListed: b,
      earlier: [a, b],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['TAGLINE_REVERTED'] });
  });

  it('Several code changes in one poll', () => {
    const before = aListing();
    const after = aListing({
      title: 'Acme CRM Pro',
      price: { text: '$59/mo', amount: 59 },
    });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({
      source: 'RULE',
      kinds: ['RENAMED', 'PRICE_CHANGED'],
    });
  });

  it('New tagline goes to the LLM', () => {
    const before = aListing();
    const after = aListing({ tagline: 'The fastest CRM' });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('writes a return whose tagline goes back to an earlier value as BACK and reverted', () => {
    const [a, b] = [aListing({ tagline: 'A' }), aListing({ tagline: 'B' })];

    const result = classifier.classify({
      listing: a,
      previous: notListedBefore,
      lastListed: b,
      earlier: [a, b],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK', 'TAGLINE_REVERTED'] });
  });

  it('writes a listed poll with no poll before it as the first listing', () => {
    const result = classifier.classify({
      listing: aListing(),
      previous: null,
      lastListed: null,
      earlier: [],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['NOW_LISTED'] });
  });

  it('sends the whole change to the LLM when a new tagline comes with a price change', () => {
    const before = aListing();
    const after = aListing({
      tagline: 'The fastest CRM',
      price: { text: '$59/mo', amount: 59 },
    });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('Return with a new tagline', () => {
    const last = aListing();
    const after = aListing({ tagline: 'Back and better' });

    const result = classifier.classify({
      listing: after,
      previous: notListedBefore,
      lastListed: last,
      earlier: [last],
    });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('compares the price texts when neither price was read', () => {
    const unread = { amount: null, currency: null, period: null };
    const before = aListing({ price: { text: 'Contact sales', ...unread } });
    const after = aListing({ price: { text: 'Ask us', ...unread } });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it.each([
    ['currency', { currency: 'EUR' }],
    ['period', { period: 'YEAR' }],
  ] as const)('writes a price change by code when only the %s changed', (_part, changed) => {
    const before = aListing();
    const after = aListing({ price: changed });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it('writes a price that became readable as a price change', () => {
    const unread = { amount: null, currency: null, period: null };
    const before = aListing({ price: { text: '$49/mo', ...unread } });
    const after = aListing();

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it('puts BACK before the changed fields of a return', () => {
    const last = aListing();
    const after = aListing({ title: 'Acme CRM Pro' });

    const result = classifier.classify({
      listing: after,
      previous: notListedBefore,
      lastListed: last,
      earlier: [last],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK', 'RENAMED'] });
  });

  it('writes a return with a new price as BACK and a price change', () => {
    const last = aListing();
    const after = aListing({ price: { text: '$59/mo', amount: 59 } });

    const result = classifier.classify({
      listing: after,
      previous: notListedBefore,
      lastListed: last,
      earlier: [last],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK', 'PRICE_CHANGED'] });
  });

  it('writes a return with a removed description as BACK and the removal', () => {
    const last = aListing();
    const after = aListing({ description: null });

    const result = classifier.classify({
      listing: after,
      previous: notListedBefore,
      lastListed: last,
      earlier: [last],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK', 'DESCRIPTION_REMOVED'] });
  });

  it.each([
    ['tagline', 'TAGLINE_REMOVED', { tagline: null }],
    ['description', 'DESCRIPTION_REMOVED', { description: null }],
  ] as const)('writes a removed %s by code', (_field, kind, removed) => {
    const before = aListing();

    const result = classifier.classify({
      listing: aListing(removed),
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'RULE', kinds: [kind] });
  });

  it('writes a description that went back to an earlier value by code', () => {
    const a = aListing({ description: 'A' });
    const b = aListing({ description: 'B' });

    const result = classifier.classify({
      listing: a,
      previous: listedBefore(b),
      lastListed: b,
      earlier: [a, b],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['DESCRIPTION_REVERTED'] });
  });

  it('sends a description never seen before to the LLM', () => {
    const before = aListing();
    const after = aListing({ description: 'Brand new text' });

    const result = classifier.classify({
      listing: after,
      previous: listedBefore(before),
      lastListed: before,
      earlier: [before],
    });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('writes a tagline that came back after being removed as reverted', () => {
    const withTagline = aListing({ tagline: 'Simple CRM' });
    const without = aListing({ tagline: null });

    const result = classifier.classify({
      listing: withTagline,
      previous: listedBefore(without),
      lastListed: without,
      earlier: [withTagline, without],
    });

    expect(result).toEqual({ source: 'RULE', kinds: ['TAGLINE_REVERTED'] });
  });

  it('sends a tagline that appeared with a new text after being removed to the LLM', () => {
    const without = aListing({ tagline: null });

    const result = classifier.classify({
      listing: aListing({ tagline: 'Fresh words' }),
      previous: listedBefore(without),
      lastListed: without,
      earlier: [without],
    });

    expect(result).toEqual({ source: 'LLM' });
  });
});
