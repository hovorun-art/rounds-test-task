import type { PricePoint } from '@competitor-pulse/contracts';
import { i18n } from '../../i18n';

export type PriceDelta = { amount: number; currency: string | null; since: string };

/** How much the current price differs from the last listed price before it, and since when; null when it did not change. */
export function priceDelta(points: PricePoint[]): PriceDelta | null {
  const current = points.at(-1);
  if (current?.price?.amount == null) return null;
  const earlier = points.slice(0, -1).filter((point) => point.price?.amount != null).at(-1);
  if (earlier?.price?.amount == null) return null;
  const amount = current.price.amount - earlier.price.amount;
  return amount === 0 ? null : { amount, currency: current.price.currency, since: current.fetchedAt };
}

/** "+$10", "-$10", "+$2.50"; a plain signed number when the price has no currency. */
export function formatDelta({ amount, currency }: Pick<PriceDelta, 'amount' | 'currency'>): string {
  const options = { signDisplay: 'exceptZero', maximumFractionDigits: Number.isInteger(amount) ? 0 : 2, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 } as const;
  return new Intl.NumberFormat(i18n.language, currency ? { ...options, style: 'currency', currency } : options).format(amount);
}
