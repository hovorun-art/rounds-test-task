import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { PriceParserFallback } from '../../domain/listing/price-parser-fallback.js';
import { NotImplementedPriceParserFallback } from '../summary/not-implemented-price-parser-fallback.js';
import { Sha256ListingHasher } from '@competitor-pulse/kernel';
import { ListingNormalizerImpl } from './listing-normalizer.impl.js';

const listingHasher = new Sha256ListingHasher();

const aRaw = (fields: Record<string, unknown> = {}) => ({
  title: 'Acme CRM',
  tagline: 'Simple CRM',
  description: 'Track leads',
  price: '$39/mo',
  ...fields,
});

describe('ListingNormalizerImpl', () => {
  let normalizer: ListingNormalizerImpl;

  beforeEach(() => {
    normalizer = new ListingNormalizerImpl({
      priceParserFallback: new NotImplementedPriceParserFallback(),
      listingHasher,
    });
  });

  describe('Unread price stays text', () => {
    it('hands a price the strict parser cannot read to the fallback', () => {
      const fallback = mockDeep<PriceParserFallback>();
      fallback.parse.mockImplementationOnce(() => {
        throw new Error('not implemented');
      });

      new ListingNormalizerImpl({ priceParserFallback: fallback, listingHasher }).normalize({
        raw: aRaw({ price: 'Contact sales' }),
      });

      expect(fallback.parse).toHaveBeenCalledWith({ text: 'Contact sales' });
    });

    it('keeps the price as its text while the fallback is not implemented', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ price: 'Contact sales' }),
      });

      expect(listing.price).toEqual({
        text: 'Contact sales',
        amount: null,
        currency: null,
        period: null,
      });
    });

    it('takes the price the fallback reads', () => {
      const fallback = mockDeep<PriceParserFallback>();
      fallback.parse.mockReturnValueOnce({
        amount: 99,
        currency: 'USD',
        period: 'MONTH',
      });

      const { listing } = new ListingNormalizerImpl({
        priceParserFallback: fallback,
        listingHasher,
      }).normalize({
        raw: aRaw({ price: 'about ninety-nine dollars a month' }),
      });

      expect(listing.price).toEqual({
        text: 'about ninety-nine dollars a month',
        amount: 99,
        currency: 'USD',
        period: 'MONTH',
      });
    });

    it.each([
      ['a price the strict parser reads', { price: '$39/mo' }],
      ['a free price', { price: 'Free' }],
      ['a zero price', { price: '$0/mo' }],
      ['a missing price', { price: null }],
    ])('does not ask the fallback for %s', (_case, fields) => {
      const fallback = mockDeep<PriceParserFallback>();

      new ListingNormalizerImpl({ priceParserFallback: fallback, listingHasher }).normalize({
        raw: aRaw(fields),
      });

      expect(fallback.parse).not.toHaveBeenCalled();
    });
  });

  describe('Whitespace and entities do not matter', () => {
    it('gives equal hashes for a text with an entity and one with extra spacing', () => {
      const first = normalizer.normalize({
        raw: aRaw({ title: 'Acme &amp; Co' }),
      });
      const second = normalizer.normalize({
        raw: aRaw({ title: '  Acme   & Co ' }),
      });

      expect(second.hash).toBe(first.hash);
    });

    it('decodes entities in the title', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ title: 'Acme &amp; Co' }),
      });

      expect(listing.title).toBe('Acme & Co');
    });

    it('collapses spaces, tabs and newlines inside the description', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ description: 'Track   leads\t and\n\ndeals ' }),
      });

      expect(listing.description).toBe('Track leads and deals');
    });

    it('collapses spaces, tabs and newlines inside the tagline', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ tagline: ' Simple \t\n CRM' }),
      });

      expect(listing.tagline).toBe('Simple CRM');
    });

    it('treats a non-breaking space and a trailing newline as plain spacing', () => {
      const first = normalizer.normalize({ raw: aRaw({ title: 'Acme CRM' }) });
      const second = normalizer.normalize({
        raw: aRaw({ title: 'Acme&nbsp;CRM\n' }),
      });

      expect(second.hash).toBe(first.hash);
    });
  });

  describe('Price formats do not matter', () => {
    it.each(['$39/mo', '$39.00/mo', '$39 / month', 'USD 39 per month'])('reads %s as 39 USD a month', (price) => {
      const { listing } = normalizer.normalize({ raw: aRaw({ price }) });

      expect(listing.price).toEqual({
        text: price,
        amount: 39,
        currency: 'USD',
        period: 'MONTH',
      });
    });

    it.each([
      { price: '$1,200/mo', amount: 1200, currency: 'USD' },
      { price: '$39.5/mo', amount: 39.5, currency: 'USD' },
      { price: '£25/mo', amount: 25, currency: 'GBP' },
      { price: 'usd 39/mo', amount: 39, currency: 'USD' },
    ])('reads $price as $amount $currency a month', ({ price, amount, currency }) => {
      const { listing } = normalizer.normalize({ raw: aRaw({ price }) });

      expect(listing.price).toEqual({
        text: price,
        amount,
        currency,
        period: 'MONTH',
      });
    });

    it('gives equal hashes for the formats of one price', () => {
      const short = normalizer.normalize({ raw: aRaw({ price: '$39/mo' }) });
      const words = normalizer.normalize({
        raw: aRaw({ price: 'USD 39.00 per month' }),
      });

      expect(words.hash).toBe(short.hash);
    });

    it.each(['$12/seat/mo', '$12.00 / seat / month', 'USD 12 per seat per month'])(
      'reads the per-seat price %s as 12 USD a month',
      (price) => {
        const { listing } = normalizer.normalize({ raw: aRaw({ price }) });

        expect(listing.price).toEqual({ text: price, amount: 12, currency: 'USD', period: 'MONTH' });
      },
    );

    it.each(['$120/seat/yr', 'USD 120 per seat per year'])('reads the per-seat price %s as 120 USD a year', (price) => {
      const { listing } = normalizer.normalize({ raw: aRaw({ price }) });

      expect(listing.price).toEqual({ text: price, amount: 120, currency: 'USD', period: 'YEAR' });
    });

    it('gives equal hashes for the formats of one per-seat price', () => {
      const short = normalizer.normalize({ raw: aRaw({ price: '€8.00/seat/mo' }) });
      const words = normalizer.normalize({ raw: aRaw({ price: 'EUR 8 per seat per month' }) });

      expect(words.hash).toBe(short.hash);
    });

    it('reads a yearly euro price', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ price: '€390/yr' }),
      });

      expect(listing.price).toEqual({
        text: '€390/yr',
        amount: 390,
        currency: 'EUR',
        period: 'YEAR',
      });
    });

    it('tells a monthly price from a yearly one', () => {
      const monthly = normalizer.normalize({ raw: aRaw({ price: '$39/mo' }) });
      const yearly = normalizer.normalize({ raw: aRaw({ price: '$39/yr' }) });

      expect(yearly.hash).not.toBe(monthly.hash);
    });
  });

  describe('Free prices are equal', () => {
    it.each(['Free', 'Free forever', '$0/mo', '$0.00 / year', '$0/seat/mo'])('reads %s as amount 0 only', (price) => {
      const { listing } = normalizer.normalize({ raw: aRaw({ price }) });

      expect(listing.price).toEqual({
        text: price,
        amount: 0,
        currency: null,
        period: null,
      });
    });

    it('gives equal hashes for Free and $0/mo', () => {
      const free = normalizer.normalize({ raw: aRaw({ price: 'Free' }) });
      const zero = normalizer.normalize({ raw: aRaw({ price: '$0/mo' }) });

      expect(zero.hash).toBe(free.hash);
    });
  });

  describe('An unreadable price is compared as text', () => {
    it('keeps only the text and gives different hashes for different texts', () => {
      const sales = normalizer.normalize({
        raw: aRaw({ price: 'Contact sales' }),
      });
      const us = normalizer.normalize({ raw: aRaw({ price: 'Contact us' }) });

      expect(sales.listing.price).toEqual({
        text: 'Contact sales',
        amount: null,
        currency: null,
        period: null,
      });
      expect(us.hash).not.toBe(sales.hash);
    });

    it.each(['$12/seat', '$12 per seat', '$12/seat/week'])('keeps the per-seat price %s with no month or year as text', (price) => {
      const { listing } = normalizer.normalize({ raw: aRaw({ price }) });

      expect(listing.price).toEqual({ text: price, amount: null, currency: null, period: null });
    });

    it('does not parse a period other than month and year', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ price: '$39/week' }),
      });

      expect(listing.price).toEqual({
        text: '$39/week',
        amount: null,
        currency: null,
        period: null,
      });
    });
  });

  describe('A changed field changes the hash', () => {
    it.each([
      { field: 'title', value: 'Acme CRM Pro' },
      { field: 'tagline', value: 'CRM for teams' },
      { field: 'description', value: 'Track leads and deals' },
      { field: 'price', value: '$49/mo' },
    ])('differs when the $field differs', ({ field, value }) => {
      const before = normalizer.normalize({ raw: aRaw() });

      const after = normalizer.normalize({ raw: aRaw({ [field]: value }) });

      expect(after.hash).not.toBe(before.hash);
    });
  });

  describe('Other fields are ignored', () => {
    it('gives equal hashes when only the noise differs', () => {
      const first = normalizer.normalize({
        raw: aRaw({
          requestId: 'a',
          renderedAt: '2026-12-01',
          viewerCount: 1,
          cache: { hit: true },
          promoBanner: 'Sale',
        }),
      });
      const second = normalizer.normalize({
        raw: aRaw({
          requestId: 'b',
          renderedAt: '2026-12-02',
          viewerCount: 99,
          cache: { hit: false },
          promoBanner: null,
        }),
      });

      expect(second.hash).toBe(first.hash);
    });
  });

  describe('A missing, empty or null field counts as removed', () => {
    it.each([{ tagline: undefined }, { tagline: '' }, { tagline: null }, { tagline: '  ' }])(
      'reads %o as no tagline, with one hash',
      (damage) => {
        const full = normalizer.normalize({ raw: aRaw() });
        const damaged = normalizer.normalize({ raw: aRaw(damage) });
        const missing = normalizer.normalize({
          raw: { title: 'Acme CRM', description: 'Track leads', price: '$39/mo' },
        });

        expect(damaged.listing.tagline).toBeNull();
        expect(damaged.hash).toBe(missing.hash);
        expect(damaged.hash).not.toBe(full.hash);
      },
    );

    it('reads a field that is not a string as null', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ title: 42, tagline: {} }),
      });

      expect(listing.title).toBeNull();
      expect(listing.tagline).toBeNull();
    });

    it('reads a missing title as null', () => {
      const { listing } = normalizer.normalize({
        raw: { tagline: 'Simple CRM' },
      });

      expect(listing.title).toBeNull();
    });

    it('reads a missing price as no price', () => {
      const { listing } = normalizer.normalize({ raw: { title: 'Acme CRM' } });

      expect(listing.price).toEqual({
        text: null,
        amount: null,
        currency: null,
        period: null,
      });
    });
  });
});
