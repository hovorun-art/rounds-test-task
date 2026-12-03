import { decodeHTML } from 'entities';
import { ListingFieldSchema, type Listing, type ListingField, type Price } from '@competitor-pulse/contracts';
import type { ListingHasher } from '@competitor-pulse/kernel';
import type {
  ListingNormalizer,
  NormalizeListingNormalizerRequest,
  NormalizeListingNormalizerResponse,
} from '../../domain/listing/listing-normalizer.js';

const FREE_PRICE = /^free(?: forever)?$/i;
/** A per-seat price ("/seat/mo", "per seat per month") is read as the price of its period. */
const PRICE =
  /^(?:([$€£])|([A-Za-z]{3}) ?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))? ?(?:(?:\/ ?seat ?)?\/ ?(mo|month|yr|year)|(?:per seat )?per (month|year))$/i;
const CURRENCY_OF_SYMBOL: Record<string, string> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
};

const LISTING_FIELDS = ListingFieldSchema.options;
const LISTING_KEYS = {
  TITLE: 'title',
  TAGLINE: 'tagline',
  DESCRIPTION: 'description',
  PRICE: 'price',
} as const;

export interface ListingNormalizerImplDeps {
  listingHasher: ListingHasher;
}

export class ListingNormalizerImpl implements ListingNormalizer {
  constructor(private readonly d: ListingNormalizerImplDeps) {}

  normalize(req: NormalizeListingNormalizerRequest): NormalizeListingNormalizerResponse {
    const read: Listing = {
      title: this.text(req.raw.title),
      tagline: this.text(req.raw.tagline),
      description: this.text(req.raw.description),
      price: this.price(this.text(req.raw.price)),
    };
    const missing = LISTING_FIELDS.filter((field) => this.lacks(read, field));
    const listing: Listing = { ...read };
    for (const field of missing) {
      if (req.before && req.keep.includes(field)) {
        const key = LISTING_KEYS[field];
        Object.assign(listing, { [key]: req.before[key] });
      }
    }
    return { listing, hash: this.d.listingHasher.hash(listing), missing, banner: this.text(req.raw.promoBanner) };
  }

  private lacks(listing: Listing, field: ListingField): boolean {
    return field === 'PRICE' ? listing.price.text === null : listing[LISTING_KEYS[field]] === null;
  }

  private text(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const text = decodeHTML(value).replace(/\s+/g, ' ').trim();
    return text === '' ? null : text;
  }

  private price(text: string | null): Price {
    const unread: Price = { text, amount: null, currency: null, period: null };
    if (text === null) {
      return unread;
    }
    if (FREE_PRICE.test(text)) {
      return { ...unread, amount: 0 };
    }
    const match = PRICE.exec(text);
    if (!match) {
      return unread;
    }
    const [, symbol, code, whole, cents, shortPeriod, longPeriod] = match;
    const amount = Number(`${whole!.replaceAll(',', '')}.${cents ?? '0'}`);
    if (amount === 0) {
      return { ...unread, amount: 0 };
    }
    return {
      text,
      amount,
      currency: symbol ? CURRENCY_OF_SYMBOL[symbol]! : code!.toUpperCase(),
      period: (shortPeriod ?? longPeriod!).toLowerCase().startsWith('y') ? 'YEAR' : 'MONTH',
    };
  }
}
