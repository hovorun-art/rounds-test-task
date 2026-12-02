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

describe('ChangeClassifierImpl', () => {
  let classifier: ChangeClassifierImpl;

  beforeEach(() => {
    classifier = new ChangeClassifierImpl();
  });

  it('Price change by code', () => {
    const before = aListing();
    const after = aListing({ price: { text: '$59/mo', amount: 59 } });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it('Rename goes to the LLM', () => {
    const before = aListing();
    const after = aListing({ title: 'Acme CRM Pro' });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('Delisting by code', () => {
    const before = aListing();

    const result = classifier.classify({ listing: null, before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['DELISTED'] });
  });

  it('Return by code', () => {
    const last = aListing();

    const result = classifier.classify({ listing: aListing(), before: last, returned: true });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK'] });
  });

  it('First listing by code', () => {
    const result = classifier.classify({ listing: aListing(), before: null, returned: true });

    expect(result).toEqual({ source: 'RULE', kinds: ['NOW_LISTED'] });
  });

  it('Several code changes in one poll', () => {
    const before = aListing();
    const after = aListing({
      tagline: null,
      price: { text: '$59/mo', amount: 59 },
    });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({
      source: 'RULE',
      kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
    });
  });

  it('New tagline goes to the LLM', () => {
    const before = aListing();
    const after = aListing({ tagline: 'The fastest CRM' });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('writes a listing with nothing to compare with as the first listing', () => {
    const result = classifier.classify({ listing: aListing(), before: null, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['NOW_LISTED'] });
  });

  it('One call covers the whole change', () => {
    const before = aListing();
    const after = aListing({
      title: 'Acme CRM Free',
      price: { text: 'Free', amount: 0 },
    });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('sends the whole change to the LLM when a new tagline comes with a price change', () => {
    const before = aListing();
    const after = aListing({
      tagline: 'The fastest CRM',
      price: { text: '$59/mo', amount: 59 },
    });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('Return with a new tagline', () => {
    const last = aListing();
    const after = aListing({ tagline: 'Back and better' });

    const result = classifier.classify({ listing: after, before: last, returned: true });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('compares the price texts when neither price was read', () => {
    const unread = { amount: null, currency: null, period: null };
    const before = aListing({ price: { text: 'Contact sales', ...unread } });
    const after = aListing({ price: { text: 'Ask us', ...unread } });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it.each([
    ['currency', { currency: 'EUR' }],
    ['period', { period: 'YEAR' }],
  ] as const)('writes a price change by code when only the %s changed', (_part, changed) => {
    const before = aListing();
    const after = aListing({ price: changed });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it('writes a price that became readable as a price change', () => {
    const unread = { amount: null, currency: null, period: null };
    const before = aListing({ price: { text: '$49/mo', ...unread } });
    const after = aListing();

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
  });

  it('sends a return with a new title to the LLM', () => {
    const last = aListing();
    const after = aListing({ title: 'Acme CRM Pro' });

    const result = classifier.classify({ listing: after, before: last, returned: true });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('Return with a new price by code', () => {
    const last = aListing();
    const after = aListing({ price: { text: '$59/mo', amount: 59 } });

    const result = classifier.classify({ listing: after, before: last, returned: true });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK', 'PRICE_CHANGED'] });
  });

  it('writes a return with a removed description as BACK and the removal', () => {
    const last = aListing();
    const after = aListing({ description: null });

    const result = classifier.classify({ listing: after, before: last, returned: true });

    expect(result).toEqual({ source: 'RULE', kinds: ['BACK', 'DESCRIPTION_REMOVED'] });
  });

  it.each([
    ['tagline', 'TAGLINE_REMOVED', { tagline: null }],
    ['description', 'DESCRIPTION_REMOVED', { description: null }],
  ] as const)('Removed text by code: %s', (_field, kind, removed) => {
    const before = aListing();

    const result = classifier.classify({ listing: aListing(removed), before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: [kind] });
  });

  it('sends a description never seen before to the LLM', () => {
    const before = aListing();
    const after = aListing({ description: 'Brand new text' });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('sends a tagline that came back after being removed to the LLM', () => {
    const withTagline = aListing({ tagline: 'Simple CRM' });
    const without = aListing({ tagline: null });

    const result = classifier.classify({ listing: withTagline, before: without, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });

  it('writes both removed texts by code, tagline first', () => {
    const before = aListing();

    const result = classifier.classify({ listing: aListing({ tagline: null, description: null }), before, returned: false });

    expect(result).toEqual({ source: 'RULE', kinds: ['TAGLINE_REMOVED', 'DESCRIPTION_REMOVED'] });
  });

  it('sends a reworded price text with the same amount to the LLM, since code has no line for it', () => {
    const before = aListing();
    const after = aListing({ price: { text: '$49 per month' } });

    const result = classifier.classify({ listing: after, before, returned: false });

    expect(result).toEqual({ source: 'LLM' });
  });
});
