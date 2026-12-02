import { createHash } from 'node:crypto';

export interface GeneratorConfig {
  /** Changes of price, tagline, description or title a competitor goes through a day, on average. */
  changesPerDay: number;
  /** Part of the answers that fail with a 5xx status. */
  failureRate: number;
  /** Part of the answers with one listing field missing, empty or null. */
  partialRate: number;
  /** Part of the hours in which a competitor is not listed. */
  delistedRate: number;
  noise: boolean;
  formatVariants: boolean;
}

export interface GeneratedListing {
  title: string;
  tagline: string;
  description: string;
  price: { amount: number; currency: string; period: 'MONTH' };
}

export type Answer =
  | { kind: 'listing'; body: Record<string, unknown> }
  | { kind: 'not-listed' }
  | { kind: 'failure'; status: 500 | 502 | 503; body: string };

const DAY_SECONDS = 86_400;
const SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£' };
const CURRENCIES = ['USD', 'EUR', 'GBP'];
const LISTING_FIELDS = ['title', 'tagline', 'price', 'description'];
const FAILURES = [
  { status: 500, body: '{"error":"internal_error"}' },
  { status: 502, body: '<html><body><h1>502 Bad Gateway</h1></body></html>' },
  { status: 503, body: '{"error":"service_unavailable"}' },
] as const;

/**
 * Listings of generated competitors, the same for the same id and time: the fake source answers from it and the
 * seeder writes the history from it. A competitor's version is a pure function of time, so SQL can compute it too:
 * `floor((seconds + phase) / period)`.
 */
export class ListingGenerator {
  private readonly config: GeneratorConfig;

  constructor(config: Partial<GeneratorConfig> = {}) {
    this.config = {
      changesPerDay: 1,
      failureRate: 0.02,
      partialRate: 0.01,
      delistedRate: 0.01,
      noise: true,
      formatVariants: true,
      ...config,
    };
  }

  idOf(index: number): string {
    return `competitor-${String(index + 1).padStart(5, '0')}`;
  }

  /** Seconds between two changes of one competitor, and its offset: `version = floor((seconds + phase) / period)`. */
  timing(id: string): { period: number; phase: number } {
    const period = Math.round((DAY_SECONDS / this.config.changesPerDay) * (0.75 + 0.5 * this.unit(id, 'period')));
    return { period, phase: Math.floor(this.unit(id, 'phase') * period) };
  }

  versionAt(id: string, seconds: number): number {
    const { period, phase } = this.timing(id);
    return Math.floor((seconds + phase) / period);
  }

  /** The second a version starts at. */
  startOf(id: string, version: number): number {
    const { period, phase } = this.timing(id);
    return version * period - phase;
  }

  /** The listing of a version: every version moves one field, in turn price, tagline, description, title. */
  listing(id: string, version: number): GeneratedListing {
    const [priceStep, taglineStep, descriptionStep, titleStep] = [0, 1, 2, 3].map((field) =>
      Math.floor((version - field + 4) / 4),
    ) as [number, number, number, number];
    const name = `Competitor ${id.slice(-5)}`;
    const base = Math.floor(this.unit(id, 'price') * 90);
    return {
      title: `${name} r${titleStep}`,
      tagline: `Tagline ${taglineStep} of ${name}`,
      description: `${name} description, revision ${descriptionStep}. Track leads & deals in one place.`,
      price: {
        amount: 10 + ((priceStep * 7 + base) % 90),
        currency: CURRENCIES[Math.floor(this.unit(id, 'currency') * CURRENCIES.length)]!,
        period: 'MONTH',
      },
    };
  }

  /** The hash the server stores for a listing it reads as `listing`. */
  hashOf(listing: GeneratedListing): string {
    const { amount, currency, period } = listing.price;
    const compared = [listing.title, listing.tagline, listing.description, { amount, currency, period }];
    return createHash('sha256').update(JSON.stringify(compared)).digest('hex');
  }

  /** What the source answers for an id at a second. */
  answer(id: string, seconds: number): Answer {
    const hour = Math.floor(seconds / 3600);
    if (this.unit(id, 'delisted', hour) < this.config.delistedRate) {
      return { kind: 'not-listed' };
    }
    if (this.unit(id, 'failure', seconds) < this.config.failureRate) {
      return { kind: 'failure', ...FAILURES[Math.floor(this.unit(id, 'failure-kind', seconds) * FAILURES.length)]! };
    }
    const body = this.render(id, seconds);
    if (this.unit(id, 'partial', seconds) < this.config.partialRate) {
      this.damage(id, seconds, body);
    }
    return { kind: 'listing', body };
  }

  /** A pseudo-random number in [0, 1) that depends only on its parts. */
  unit(...parts: (string | number)[]): number {
    const digest = createHash('sha256').update(parts.join('|')).digest();
    return digest.readUIntBE(0, 6) / 2 ** 48;
  }

  private render(id: string, seconds: number): Record<string, unknown> {
    const listing = this.listing(id, this.versionAt(id, seconds));
    const variant = (field: string) => this.unit(id, field, seconds);
    const body: Record<string, unknown> = {
      id,
      title: this.text(listing.title, variant('title')),
      tagline: this.text(listing.tagline, variant('tagline')),
      price: this.price(listing.price, variant('price')),
      description: this.text(listing.description, variant('description')),
    };
    if (this.config.noise) {
      Object.assign(body, {
        renderedAt: new Date(seconds * 1000).toISOString(),
        requestId: createHash('sha256').update(`${id}|${seconds}`).digest('hex').slice(0, 32),
        promoBanner: [null, 'Spring sale: 20% off annual plans', 'New: integrations marketplace'][seconds % 3],
        viewerCount: Math.floor(variant('viewers') * 200),
        cache: { hit: variant('cache') < 0.5, ageSeconds: Math.floor(variant('age') * 300) },
      });
    }
    return body;
  }

  private text(value: string, choice: number): string {
    if (!this.config.formatVariants) {
      return value;
    }
    const variants = [
      value,
      value,
      `  ${value} `,
      value.replace(/ /g, '  '),
      value.replace(/&/g, '&amp;'),
      value.replace(' ', '&nbsp;'),
      `${value}\n`,
    ];
    return variants[Math.floor(choice * variants.length)]!;
  }

  private price({ amount, currency }: GeneratedListing['price'], choice: number): string {
    const symbol = SYMBOLS[currency]!;
    const variants = [
      `${symbol}${amount}/mo`,
      `${symbol}${amount} / month`,
      `${currency} ${amount} per month`,
      `${symbol}${amount}.00/mo`,
    ];
    return this.config.formatVariants ? variants[Math.floor(choice * variants.length)]! : variants[0]!;
  }

  private damage(id: string, seconds: number, body: Record<string, unknown>): void {
    const field = LISTING_FIELDS[Math.floor(this.unit(id, 'field', seconds) * LISTING_FIELDS.length)]!;
    const damage = Math.floor(this.unit(id, 'damage', seconds) * 3);
    if (damage === 0) {
      delete body[field];
    } else {
      body[field] = damage === 1 ? '' : null;
    }
  }
}
