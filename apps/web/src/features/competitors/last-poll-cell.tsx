import type { LastPoll } from '@competitor-pulse/contracts';
import { useTranslation } from 'react-i18next';
import { timeAgo } from '../../time';

export function LastPollCell({ lastPoll }: { lastPoll: LastPoll | null }) {
  const { t } = useTranslation();
  if (!lastPoll) return <span className="poll-none">{t('competitors.lastPoll.none')}</span>;

  const ago = timeAgo(lastPoll.fetchedAt);
  if (lastPoll.outcome === 'FAILED') {
    return (
      <>
        <span className="poll-failed">{t('competitors.lastPoll.failed', { ago })}</span>
        <span className="poll-detail">{t(`failure.${lastPoll.failure ?? 'UNREADABLE'}`)}</span>
      </>
    );
  }
  if (lastPoll.outcome === 'NOT_LISTED') {
    return (
      <>
        <span>{t('competitors.lastPoll.notFound', { ago })}</span>
        <span className="poll-detail">{t('competitors.lastPoll.notFoundHint')}</span>
      </>
    );
  }
  return <span className="poll-ok">{t('competitors.lastPoll.ok', { ago })}</span>;
}
