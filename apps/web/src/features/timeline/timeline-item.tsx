import type { Snapshot } from '@competitor-pulse/contracts';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate, formatDateTime, formatTime } from '../../time';
import { changedFields, type FieldChange, type TimelineEntry } from './timeline-entries';
import { SummaryLine } from './summary-line';
import { abridge } from './word-diff';

export function TimelineItem({ entry }: { entry: TimelineEntry }) {
  if (entry.kind === 'run') {
    return (
      <Item marker={entry.notListed ? 'gone' : 'run'}>
        <Run entry={entry} />
      </Item>
    );
  }
  const { snapshot } = entry;
  return (
    <Item marker={entry.kind === 'change' ? 'change' : 'failed'} time={formatDateTime(snapshot.fetchedAt)}>
      {entry.kind === 'change' ? <ChangeCard snapshot={snapshot} /> : <FailedRow snapshot={snapshot} />}
    </Item>
  );
}

function Item({ marker, time, children }: { marker: string; time?: string; children: ReactNode }) {
  return (
    <li className="tl-item">
      <span className="tl-time">{time}</span>
      <span className={`tl-rail tl-marker-${marker}`} aria-hidden="true" />
      <div className="tl-content">{children}</div>
    </li>
  );
}

function Run({ entry }: { entry: Extract<TimelineEntry, { kind: 'run' }> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const start = entry.snapshots.at(-1)!.fetchedAt;
  const end = entry.snapshots[0]!.fetchedAt;
  const endLabel = formatDate(start) === formatDate(end) ? formatTime(end) : formatDateTime(end);
  const label = t(entry.notListed ? 'timeline.gone' : 'timeline.run', { count: entry.snapshots.length });
  return (
    <>
      <button type="button" className="tl-run" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{label}</span>
        <span className="tl-range">
          {formatDateTime(start)} – {endLabel}
        </span>
      </button>
      {open && (
        <div className="tl-run-polls">
          {entry.snapshots.map((snapshot) => (
            <span key={snapshot.id}>{formatDateTime(snapshot.fetchedAt)}</span>
          ))}
        </div>
      )}
    </>
  );
}

function FailedRow({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useTranslation();
  return (
    <div className="tl-failed">
      <span className="tl-failed-title">{t('timeline.failed')}</span>
      <span className="muted">{t(`failure.${snapshot.failure ?? 'UNREADABLE'}`)}</span>
    </div>
  );
}

function ChangeCard({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useTranslation();
  return (
    <article className="card tl-change" aria-label={t('timeline.changeAt', { time: formatDateTime(snapshot.fetchedAt) })}>
      {snapshot.summaryStatus && (
        <SummaryLine
          summary={snapshot.summary}
          summaryStatus={snapshot.summaryStatus}
          changes={snapshot.changes}
          listing={snapshot.listing}
          previous={snapshot.previous}
        />
      )}
      {changedFields(snapshot).map((change) => (
        <div key={change.field} className="tl-field">
          <span className="tl-field-name">{t(`timeline.fields.${change.field}`)}</span>
          <FieldValue change={change} />
        </div>
      ))}
    </article>
  );
}

function FieldValue({ change }: { change: FieldChange }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  if ('segments' in change) {
    const abridged = change.field === 'description' ? abridge(change.segments) : { segments: change.segments, trimmed: false };
    return (
      <div>
        <p className="tl-text">
          {(expanded ? change.segments : abridged.segments).map((segment, index) => (
            <span key={index}>
              {index > 0 && ' '}
              {segment.type === 'removed' && <del className="tl-del">{segment.text}</del>}
              {segment.type === 'added' && <ins className="tl-ins">{segment.text}</ins>}
              {segment.type === 'same' && segment.text}
            </span>
          ))}
        </p>
        {abridged.trimmed && (
          <button type="button" className="link-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {t(expanded ? 'timeline.hideFull' : 'timeline.showFull')}
          </button>
        )}
      </div>
    );
  }
  const show = (value: string | null) =>
    value === null ? t('timeline.absent') : change.field === 'status' ? t(`timeline.status.${value}`) : value;
  return (
    <p className="tl-pair">
      <del className="tl-del">{show(change.before)}</del> <ins className="tl-ins">{show(change.after)}</ins>
    </p>
  );
}
