import type { LastChange } from '@competitor-pulse/contracts';
import { useTranslation } from 'react-i18next';
import { isWithinDay, timeAgo } from '../../time';
import { SummaryLine } from '../timeline/summary-line';

export function isChangedInDay(lastChange: LastChange | null): lastChange is LastChange {
  return lastChange !== null && isWithinDay(lastChange.fetchedAt);
}

/** The mark, time and summary of a change in the last 24 hours; a muted note when the competitor never changed. */
export function LastChangeCell({ lastChange }: { lastChange: LastChange | null }) {
  const { t } = useTranslation();
  if (!lastChange) return <span className="poll-none">{t('competitors.noChange')}</span>;
  if (!isChangedInDay(lastChange)) return null;
  return (
    <>
      <span className="changed-mark">{t('competitors.changedAt', { ago: timeAgo(lastChange.fetchedAt) })}</span>
      <SummaryLine
        summary={lastChange.summary}
        summarySource={lastChange.summarySource}
        summaryStatus={lastChange.summaryStatus}
      />
    </>
  );
}
