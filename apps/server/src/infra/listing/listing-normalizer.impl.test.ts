import { beforeEach, describe, expect, it } from 'vitest';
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
    normalizer = new ListingNormalizerImpl({ listingHasher });
  });

  describe('Unread price stays text', () => {
    it('keeps a price the strict parser cannot read as its text', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: 'Contact sales' }),
      });

      expect(listing.price).toEqual({
        text: 'Contact sales',
        amount: null,
        currency: null,
        period: null,
      });
    });
  });

  describe('Whitespace and entities do not matter', () => {
    it('gives equal hashes for a text with an entity and one with extra spacing', () => {
      const first = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ title: 'Acme &amp; Co' }),
      });
      const second = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ title: '  Acme   & Co ' }),
      });

      expect(second.hash).toBe(first.hash);
    });

    it('decodes entities in the title', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ title: 'Acme &amp; Co' }),
      });

      expect(listing.title).toBe('Acme & Co');
    });

    it('collapses spaces, tabs and newlines inside the description', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ description: 'Track   leads\t and\n\ndeals ' }),
      });

      expect(listing.description).toBe('Track leads and deals');
    });

    it('collapses spaces, tabs and newlines inside the tagline', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ tagline: ' Simple \t\n CRM' }),
      });

      expect(listing.tagline).toBe('Simple CRM');
    });

    it('treats a non-breaking space and a trailing newline as plain spacing', () => {
      const first = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ title: 'Acme CRM' }),
      });
      const second = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ title: 'Acme&nbsp;CRM\n' }),
      });

      expect(second.hash).toBe(first.hash);
    });
  });

  describe('Price formats do not matter', () => {
    it.each(['$39/mo', '$39.00/mo', '$39 / month', 'USD 39 per month'])('reads %s as 39 USD a month', (price) => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price }),
      });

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
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price }),
      });

      expect(listing.price).toEqual({
        text: price,
        amount,
        currency,
        period: 'MONTH',
      });
    });

    it('gives equal hashes for the formats of one price', () => {
      const short = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: '$39/mo' }),
      });
      const words = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: 'USD 39.00 per month' }),
      });

      expect(words.hash).toBe(short.hash);
    });

    it.each(['$12/seat/mo', '$12.00 / seat / month', 'USD 12 per seat per month'])(
      'reads the per-seat price %s as 12 USD a month',
      (price) => {
        const { listing } = normalizer.normalize({
          before: null,
          keep: [],
          raw: aRaw({ price }),
        });

        expect(listing.price).toEqual({
          text: price,
          amount: 12,
          currency: 'USD',
          period: 'MONTH',
        });
      },
    );

    it.each(['$120/seat/yr', 'USD 120 per seat per year'])('reads the per-seat price %s as 120 USD a year', (price) => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price }),
      });

      expect(listing.price).toEqual({
        text: price,
        amount: 120,
        currency: 'USD',
        period: 'YEAR',
      });
    });

    it('gives equal hashes for the formats of one per-seat price', () => {
      const short = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: '€8.00/seat/mo' }),
      });
      const words = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: 'EUR 8 per seat per month' }),
      });

      expect(words.hash).toBe(short.hash);
    });

    it('reads a yearly euro price', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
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
      const monthly = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: '$39/mo' }),
      });
      const yearly = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: '$39/yr' }),
      });

      expect(yearly.hash).not.toBe(monthly.hash);
    });
  });

  describe('Free prices are equal', () => {
    it.each(['Free', 'Free forever', '$0/mo', '$0.00 / year', '$0/seat/mo'])('reads %s as amount 0 only', (price) => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price }),
      });

      expect(listing.price).toEqual({
        text: price,
        amount: 0,
        currency: null,
        period: null,
      });
    });

    it('gives equal hashes for Free and $0/mo', () => {
      const free = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: 'Free' }),
      });
      const zero = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: '$0/mo' }),
      });

      expect(zero.hash).toBe(free.hash);
    });
  });

  describe('An unreadable price is compared as text', () => {
    it('keeps only the text and gives different hashes for different texts', () => {
      const sales = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: 'Contact sales' }),
      });
      const us = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ price: 'Contact us' }),
      });

      expect(sales.listing.price).toEqual({
        text: 'Contact sales',
        amount: null,
        currency: null,
        period: null,
      });
      expect(us.hash).not.toBe(sales.hash);
    });

    it.each(['$12/seat', '$12 per seat', '$12/seat/week'])(
      'keeps the per-seat price %s with no month or year as text',
      (price) => {
        const { listing } = normalizer.normalize({
          before: null,
          keep: [],
          raw: aRaw({ price }),
        });

        expect(listing.price).toEqual({
          text: price,
          amount: null,
          currency: null,
          period: null,
        });
      },
    );

    it('does not parse a period other than month and year', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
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
      const before = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw(),
      });

      const after = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ [field]: value }),
      });

      expect(after.hash).not.toBe(before.hash);
    });
  });

  describe('Other fields are ignored', () => {
    it('gives equal hashes when only the noise differs', () => {
      const first = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({
          requestId: 'a',
          renderedAt: '2026-12-01',
          viewerCount: 1,
          cache: { hit: true },
          promoBanner: 'Sale',
        }),
      });
      const second = normalizer.normalize({
        before: null,
        keep: [],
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
        const full = normalizer.normalize({
          before: null,
          keep: [],
          raw: aRaw(),
        });
        const damaged = normalizer.normalize({
          before: null,
          keep: [],
          raw: aRaw(damage),
        });
        const missing = normalizer.normalize({
          before: null,
          keep: [],
          raw: { title: 'Acme CRM', description: 'Track leads', price: '$39/mo' },
        });

        expect(damaged.listing.tagline).toBeNull();
        expect(damaged.hash).toBe(missing.hash);
        expect(damaged.hash).not.toBe(full.hash);
      },
    );

    it('reads a field that is not a string as null', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: aRaw({ title: 42, tagline: {} }),
      });

      expect(listing.title).toBeNull();
      expect(listing.tagline).toBeNull();
    });

    it('reads a missing title as null', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: { tagline: 'Simple CRM' },
      });

      expect(listing.title).toBeNull();
    });

    it('reads a missing price as no price', () => {
      const { listing } = normalizer.normalize({
        before: null,
        keep: [],
        raw: { title: 'Acme CRM' },
      });

      expect(listing.price).toEqual({
        text: null,
        amount: null,
        currency: null,
        period: null,
      });
    });
  });

  describe('Lacking fields', () => {
    const before = {
      title: 'Old title',
      tagline: 'Old tagline',
      description: 'Old description',
      price: {
        text: '$19/mo',
        amount: 19,
        currency: 'USD',
        period: 'MONTH' as const,
      },
    };
    const allFields = ['TITLE', 'TAGLINE', 'DESCRIPTION', 'PRICE'] as const;

    it.each([
      {
        name: 'missing',
        raw: { title: 'Acme CRM', description: 'Track leads', price: '$39/mo' },
      },
      { name: 'empty', raw: aRaw({ tagline: '  ' }) },
      { name: 'null', raw: aRaw({ tagline: null }) },
    ])('reports a $name field', ({ raw }) => {
      const { missing } = normalizer.normalize({ raw, before: null, keep: [] });

      expect(missing).toEqual(['TAGLINE']);
    });

    it('reports every lacking field, the price included', () => {
      const { missing } = normalizer.normalize({
        raw: aRaw({ title: null, price: '' }),
        before: null,
        keep: [],
      });

      expect(missing).toEqual(['TITLE', 'PRICE']);
    });

    it('reports no field for a whole answer', () => {
      const { missing } = normalizer.normalize({
        raw: aRaw(),
        before,
        keep: [...allFields],
      });

      expect(missing).toEqual([]);
    });

    it('fills a lacking field named to keep from the listing before', () => {
      const { listing, missing } = normalizer.normalize({
        raw: aRaw({ tagline: null, price: null }),
        before,
        keep: [...allFields],
      });

      expect(listing).toEqual({
        title: 'Acme CRM',
        tagline: 'Old tagline',
        description: 'Track leads',
        price: before.price,
      });
      expect(missing).toEqual(['TAGLINE', 'PRICE']);
    });

    it('leaves a lacking field not named to keep empty', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ tagline: null }),
        before,
        keep: ['TITLE'],
      });

      expect(listing.tagline).toBeNull();
    });

    it('leaves a lacking field empty when there is no listing before', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ tagline: null }),
        before: null,
        keep: [...allFields],
      });

      expect(listing.tagline).toBeNull();
    });

    it('does not replace a field the answer has', () => {
      const { listing } = normalizer.normalize({
        raw: aRaw({ tagline: 'New tagline' }),
        before,
        keep: [...allFields],
      });

      expect(listing.tagline).toBe('New tagline');
    });

    it('hashes the filled listing', () => {
      const filled = normalizer.normalize({
        raw: aRaw({ tagline: null }),
        before: { ...before, tagline: 'Simple CRM' },
        keep: ['TAGLINE'],
      });
      const whole = normalizer.normalize({
        raw: aRaw(),
        before: null,
        keep: [],
      });

      expect(filled.hash).toBe(whole.hash);
    });
  });
});
