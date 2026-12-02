import { createHash } from 'node:crypto';
import { decodeHTML } from 'entities';
import type { Listing, Price } from '@competitor-pulse/contracts';
import type {
  ListingNormalizer,
  NormalizeListingNormalizerRequest,
  NormalizeListingNormalizerResponse,
} from '../../domain/listing/listing-normalizer.js';
import type { PriceParserFallback } from '../../domain/listing/price-parser-fallback.js';

const FREE_PRICE = /^free(?: forever)?$/i;
const PRICE =
  /^(?:([$€£])|([A-Za-z]{3}) ?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))? ?(?:\/ ?(mo|month|yr|year)|per (month|year))$/i;
const CURRENCY_OF_SYMBOL: Record<string, string> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
};

export interface ListingNormalizerImplDeps {
  /** Reads a price the strict parser cannot. */
  priceParserFallback: PriceParserFallback;
}

export class ListingNormalizerImpl implements ListingNormalizer {
  constructor(private readonly d: ListingNormalizerImplDeps) {}

  normalize(req: NormalizeListingNormalizerRequest): NormalizeListingNormalizerResponse {
    const listing: Listing = {
      title: this.text(req.raw.title),
      tagline: this.text(req.raw.tagline),
      description: this.text(req.raw.description),
      price: this.price(this.text(req.raw.price)),
    };
    return { listing, hash: this.hash(listing) };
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
      return this.readByFallback(unread);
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

  /** The price the fallback reads, or the text alone when it cannot. */
  private readByFallback(unread: Price): Price {
    try {
      return {
        ...unread,
        ...this.d.priceParserFallback.parse({ text: unread.text! }),
      };
    } catch {
      return unread;
    }
  }

  /** The parsed price is compared; the text only when the price could not be read. */
  private hash(listing: Listing): string {
    const { text, amount, currency, period } = listing.price;
    const price = amount === null ? { text } : { amount, currency, period };
    const compared = [listing.title, listing.tagline, listing.description, price];
    return createHash('sha256').update(JSON.stringify(compared)).digest('hex');
  }
}
