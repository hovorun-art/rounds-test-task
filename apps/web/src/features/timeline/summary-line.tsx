import type { SummarySource, SummaryStatus } from '@competitor-pulse/contracts';
import { useTranslation } from 'react-i18next';

export type SummaryLineProps = {
  summary: string | null;
  summarySource: SummarySource | null;
  summaryStatus: SummaryStatus;
};

/** The summary the server wrote, marked as AI only when the LLM wrote it; why there is none otherwise. */
export function SummaryLine({ summary, summarySource, summaryStatus }: SummaryLineProps) {
  const { t } = useTranslation();
  if (summaryStatus === 'DONE' && summary !== null) {
    return (
      <p className="summary-line">
        {summarySource === 'LLM' && <span className="summary-ai">{t('summary.aiMark')}</span>} {summary}
      </p>
    );
  }
  const text = summaryStatus === 'PENDING' ? t('summary.pending') : t(`summary.reason.${summaryStatus}`);
  return <p className="summary-line muted">{text}</p>;
}
