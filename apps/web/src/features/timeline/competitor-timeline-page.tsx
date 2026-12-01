import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { AppShell } from '../../app-shell';
import { formatDate, formatMonthDay, timeAgo } from '../../time';
import { errorCodeOf } from '../competitors/competitors-api';
import { useCompetitors } from '../competitors/use-competitors';
import { CurrentListingCard } from './current-listing-card';
import { PriceChart } from './price-chart';
import { formatDelta, priceDelta } from './price-delta';
import { buildEntries } from './timeline-entries';
import { TimelineItem } from './timeline-item';
import { usePrices, useSnapshots } from './use-timeline';

export function CompetitorTimelinePage() {
  const { t } = useTranslation();
  const id = useParams().id!;
  const [changedOnly, setChangedOnly] = useState(false);
  const competitor = useCompetitors().data?.find((candidate) => candidate.id === id);
  const prices = usePrices(id);
  const snapshots = useSnapshots(id, changedOnly);

  if (snapshots.isError && errorCodeOf(snapshots.error) === 'NOT_FOUND') {
    return (
      <AppShell>
        <div className="card state-card">
          <p className="state-title">{t('timeline.notFound', { id })}</p>
          <p className="muted">{t('timeline.notFoundHint')}</p>
          <BackLink />
        </div>
      </AppShell>
    );
  }

  const pollList = snapshots.data?.pages.flat() ?? [];
  const lastPoll = competitor?.lastPoll;
  const currentPrice = prices.data?.at(-1);
  const delta = prices.data ? priceDelta(prices.data) : null;

  return (
    <AppShell>
      <div className="page-title">
        <BackLink />
        <h2>{id}</h2>
        {competitor && (
          <p className="muted small meta">
            <span>{t('timeline.trackedSince', { date: formatDate(competitor.createdAt) })}</span>
            {lastPoll && (
              <span>{t('timeline.lastPoll', { ago: timeAgo(lastPoll.fetchedAt), status: t(`timeline.status.${lastPoll.outcome}`) })}</span>
            )}
          </p>
        )}
      </div>

      <CurrentListingCard id={id} />

      {prices.data && prices.data.length > 0 && (
        <section className="card price-card" aria-labelledby="price-heading">
          <h3 id="price-heading" className="small muted">
            {t('timeline.price')}
          </h3>
          <p className="price-now">{currentPrice?.price ? (currentPrice.price.text ?? t('timeline.absent')) : t('timeline.priceNotListed')}</p>
          {delta && <p className="price-delta">{t('timeline.priceDelta', { delta: formatDelta(delta), date: formatMonthDay(delta.since) })}</p>}
          <PriceChart points={prices.data} />
        </section>
      )}

      <div className="polls-head">
        <h3>{t('timeline.polls')}</h3>
        <div role="group" aria-label={t('timeline.show')} className="segmented">
          <button type="button" aria-pressed={!changedOnly} onClick={() => setChangedOnly(false)}>
            {t('timeline.allPolls')}
          </button>
          <button type="button" aria-pressed={changedOnly} onClick={() => setChangedOnly(true)}>
            {t('timeline.changesOnly')}
          </button>
        </div>
      </div>

      {snapshots.isPending && (
        <div role="status" aria-label={t('app.loading')} className="card skeleton">
          <span className="skeleton-bar" style={{ width: '30%' }} />
          <span className="skeleton-bar" style={{ width: '55%' }} />
          <span className="skeleton-bar" style={{ width: '40%' }} />
        </div>
      )}
      {snapshots.isError && (
        <div role="alert" className="card state-card">
          <p className="state-title">{t('timeline.loadError')}</p>
          <div className="actions">
            <button type="button" className="button" onClick={() => snapshots.refetch()}>
              {t('app.tryAgain')}
            </button>
            <BackLink />
          </div>
        </div>
      )}
      {snapshots.data && pollList.length === 0 && (
        <div className="card state-card">
          <p className="state-title">{t(changedOnly ? 'timeline.noChanges' : 'timeline.empty')}</p>
          <p className="muted">{t(changedOnly ? 'timeline.noChangesHint' : 'timeline.emptyHint')}</p>
        </div>
      )}
      {pollList.length > 0 && (
        <ol className="tl" aria-label={t('timeline.polls')}>
          {buildEntries(pollList).map((entry) => (
            <TimelineItem key={entry.kind === 'run' ? entry.snapshots[0]!.id : entry.snapshot.id} entry={entry} />
          ))}
        </ol>
      )}
      {snapshots.hasNextPage && (
        <button type="button" className="button load-older" disabled={snapshots.isFetchingNextPage} onClick={() => snapshots.fetchNextPage()}>
          {t('timeline.loadOlder')}
        </button>
      )}
    </AppShell>
  );
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Link to="/" className="back-link">
      {t('app.backToCompetitors')}
    </Link>
  );
}
