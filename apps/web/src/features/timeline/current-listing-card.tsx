import type { CurrentListing, Listing } from '@competitor-pulse/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDayTime, formatMonthDay, isWithinDay } from '../../time';
import { ClampedText } from './clamped-text';
import { useBanners, useCurrentListing } from './use-timeline';

/** What the competitor lists right now, or, when the last poll is not OK, its last successful snapshot. */
export function CurrentListingCard({ id }: { id: string }) {
  const { t } = useTranslation();
  const { data } = useCurrentListing(id);
  if (!data?.listing || !data.listedAt) return null;
  const { lastPoll } = data;

  return (
    <section className="card now-card" aria-labelledby="now-heading">
      <div className="now-head">
        <h3 id="now-heading">{t('timeline.now.title')}</h3>
        {lastPoll?.outcome === 'LISTED' ? (
          <span className="now-live muted small">
            <span className="now-dot" aria-hidden="true" />
            {t('timeline.now.live', { time: formatDayTime(lastPoll.fetchedAt) })}
          </span>
        ) : (
          <span className="muted small">{t('timeline.now.lastSuccessful', { time: formatDayTime(data.listedAt) })}</span>
        )}
      </div>
      <Notice current={data} />
      <ListingFields listing={data.listing} since={data.since}>
        <Banners id={id} />
      </ListingFields>
    </section>
  );
}

function Notice({ current: { lastPoll, notListed } }: { current: CurrentListing }) {
  const { t } = useTranslation();
  if (notListed) {
    return (
      <p className="now-notice now-notice-gone">
        <span>
          <strong>{t('timeline.now.notFound', { time: formatDayTime(notListed.since) })}</strong>{' '}
          <span className="muted">{t('timeline.now.notFoundPolls', { count: notListed.polls })}</span>
        </span>
      </p>
    );
  }
  if (lastPoll?.outcome !== 'FAILED') return null;
  return (
    <p className="now-notice now-notice-failed">
      <span>
        <strong>{t('timeline.now.failed', { time: formatDayTime(lastPoll.fetchedAt) })}</strong>{' '}
        {lastPoll.failure && <span>{t(`failure.${lastPoll.failure}`)}</span>}
      </span>
    </p>
  );
}

function ListingFields({
  listing,
  since,
  children,
}: {
  listing: Listing;
  since: CurrentListing['since'];
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const absent = t('timeline.absent');
  const { price } = listing;
  const priceParts = [price.amount, price.currency, price.period && t(`timeline.now.period.${price.period}`)].filter(
    (part) => part != null,
  );

  return (
    <dl className="now-fields">
      <Field name={t('timeline.fields.title')}>
        <span className="now-title">{listing.title ?? absent}</span>
      </Field>
      <Field name={t('timeline.fields.tagline')} since={since.tagline}>
        <span>{listing.tagline ?? absent}</span>
      </Field>
      <Field name={t('timeline.fields.price')} since={since.price}>
        <span className="now-price">{price.text ?? absent}</span>
        {priceParts.length > 0 && <span className="muted small">{priceParts.join(' · ')}</span>}
      </Field>
      <Field name={t('timeline.fields.description')} stacked>
        <ClampedText
          text={listing.description ?? absent}
          hideLabel={t('timeline.hideFull')}
          aside={since.description && <Since iso={since.description} />}
        />
      </Field>
      {children}
    </dl>
  );
}

/** The promo banners of the last 24 hours, newest first; left out until they load. */
function Banners({ id }: { id: string }) {
  const { t } = useTranslation();
  const { data } = useBanners(id);
  if (!data) return null;
  return (
    <div className="tl-field">
      <dt className="tl-field-name">
        {t('timeline.banners.title')}
        <span className="now-banners-window">{t('timeline.banners.window')}</span>
      </dt>
      <dd className="now-value now-banners">
        {data.length === 0 ? (
          <span className="muted">{t('timeline.banners.none')}</span>
        ) : (
          <ul className="now-banner-list" aria-label={t('timeline.banners.title')}>
            {data.map((banner) => (
              <li key={banner.text} className="now-banner">
                <span>{banner.text}</span>
                <span className="muted now-banner-meta">{t('timeline.banners.lastSeen', { time: formatDayTime(banner.lastSeenAt) })}</span>
              </li>
            ))}
          </ul>
        )}
        <span className="muted now-banner-meta">{t('timeline.banners.note')}</span>
      </dd>
    </div>
  );
}

function Field({
  name,
  since,
  stacked,
  children,
}: {
  name: string;
  since?: string | null;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="tl-field">
      <dt className="tl-field-name">{name}</dt>
      <dd className={stacked ? 'now-value now-description' : 'now-value'}>
        {children}
        {since && <Since iso={since} />}
      </dd>
    </div>
  );
}

function Since({ iso }: { iso: string }) {
  const { t } = useTranslation();
  if (isWithinDay(iso)) {
    return <span className="now-changed">{t('timeline.now.changed', { time: formatDayTime(iso) })}</span>;
  }
  return <span className="muted small now-since">{t('timeline.now.since', { date: formatMonthDay(iso) })}</span>;
}
