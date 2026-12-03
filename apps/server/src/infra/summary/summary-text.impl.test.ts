import type { Listing } from '@competitor-pulse/contracts';
import { describe, expect, it } from 'vitest';
import { SummaryTextImpl } from './summary-text.impl.js';

const aListing = (priceText: string | null): Listing => ({
  title: 'Acme CRM',
  tagline: null,
  description: null,
  price: { text: priceText, amount: null, currency: null, period: null },
});

describe('SummaryTextImpl', () => {
  const summaryText = new SummaryTextImpl();

  it('Price change text', () => {
    const result = summaryText.write({
      kinds: ['PRICE_CHANGED'],
      before: aListing('$39/mo'),
      after: aListing('$29/mo'),
    });

    expect(result).toEqual({ text: 'Price changed from $39/mo to $29/mo.' });
  });

  it('Several kinds in order', () => {
    const result = summaryText.write({
      kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
      before: aListing('$49/mo'),
      after: aListing('$59/mo'),
    });

    expect(result).toEqual({ text: 'Price changed from $49/mo to $59/mo. Tagline removed.' });
  });

  it.each([
    ['DELISTED', 'No longer listed (404).'],
    ['BACK', 'Listed again.'],
    ['NOW_LISTED', 'Now listed.'],
    ['TAGLINE_REMOVED', 'Tagline removed.'],
    ['DESCRIPTION_REMOVED', 'Description removed.'],
  ] as const)('One sentence per kind: %s', (kind, text) => {
    const result = summaryText.write({ kinds: [kind], before: null, after: null });

    expect(result).toEqual({ text });
  });

  it('A price without text', () => {
    const result = summaryText.write({
      kinds: ['PRICE_CHANGED'],
      before: aListing(null),
      after: aListing('$29/mo'),
    });

    expect(result).toEqual({ text: 'Price changed from no price to $29/mo.' });
  });

  it('keeps a price text with $ patterns as written', () => {
    const result = summaryText.write({
      kinds: ['PRICE_CHANGED'],
      before: aListing('$$9 $&'),
      after: aListing('$29/mo'),
    });

    expect(result).toEqual({ text: 'Price changed from $$9 $& to $29/mo.' });
  });
});
