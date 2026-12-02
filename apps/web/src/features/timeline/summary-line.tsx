import type { ChangeKind, Listing, Price, PreviousPoll, SummaryStatus } from '@competitor-pulse/contracts';
import { useTranslation } from 'react-i18next';
import { i18n } from '../../i18n';

export type SummaryLineProps = {
  summary: string | null;
  summaryStatus: SummaryStatus;
  changes: ChangeKind[] | null;
  /** With `previous`, gives the values of a price change or a rename; without them these lines stay short. */
  listing?: Listing | null;
  previous?: PreviousPoll | null;
};

/** "$49 / month" when the price was read, else its text. */
function formatPrice(price: Price): string | null {
  if (price.amount === null) return price.text;
  const options: Intl.NumberFormatOptions = price.currency
    ? { style: 'currency', currency: price.currency, minimumFractionDigits: 0 }
    : {};
  const amount = new Intl.NumberFormat(i18n.language, options).format(price.amount);
  return price.period ? `${amount} / ${i18n.t(`timeline.now.period.${price.period}`)}` : amount;
}

/** The price texts when either side was not read, so a text is never set against a number. */
function priceValues(before: Price, after: Price) {
  const bothRead = before.amount !== null && after.amount !== null;
  return bothRead ? { from: formatPrice(before), to: formatPrice(after) } : { from: before.text, to: after.text };
}

function kindValues(kind: ChangeKind, listing?: Listing | null, previous?: PreviousPoll | null) {
  if (!listing || !previous?.listing) return null;
  if (kind === 'PRICE_CHANGED') return priceValues(previous.listing.price, listing.price);
  if (kind === 'RENAMED') return { from: previous.listing.title, to: listing.title };
  return null;
}

export function SummaryLine({ summary, summaryStatus, changes, listing, previous }: SummaryLineProps) {
  const { t } = useTranslation();
  const absent = t('timeline.absent');
  if (summaryStatus === 'DONE' && summary !== null) {
    return (
      <p className="summary-line">
        <span className="summary-ai">{t('summary.aiMark')}</span> {summary}
      </p>
    );
  }
  if (summaryStatus === 'DONE' && changes) {
    return (
      <>
        {changes.map((kind) => {
          const values = kindValues(kind, listing, previous);
          const needsValues = kind === 'PRICE_CHANGED' || kind === 'RENAMED';
          return (
            <p key={kind} className="summary-line">
              {needsValues && !values
                ? t(`summary.kindShort.${kind}`)
                : t(`summary.kind.${kind}`, { from: values?.from ?? absent, to: values?.to ?? absent })}
            </p>
          );
        })}
      </>
    );
  }
  const text = summaryStatus === 'PENDING' ? t('summary.pending') : t(`summary.reason.${summaryStatus}`);
  return <p className="summary-line muted">{text}</p>;
}
