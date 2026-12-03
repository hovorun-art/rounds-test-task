import type { Snapshot } from '@competitor-pulse/contracts';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate, formatDateTime, formatTime } from '../../time';
import { type CardField, cardFields, type FieldChange, type TimelineEntry } from './timeline-entries';
import { ClampedText } from './clamped-text';
import { SummaryLine } from './summary-line';
import { abridge } from './word-diff';

export function TimelineItem({ entry }: { entry: TimelineEntry }) {
  const { t } = useTranslation();
  if (entry.kind === 'run' && entry.notListed) {
    return (
      <Item marker="gone">
        <Fold label={t('timeline.gone', { count: entry.snapshots.length })} snapshots={entry.snapshots} />
      </Item>
    );
  }
  if (entry.kind === 'run') {
    const [newest, ...earlier] = entry.snapshots;
    return (
      <Item marker="run" time={formatDateTime(newest!.fetchedAt)}>
        <UnchangedCard snapshot={newest!} />
        {earlier.length > 0 && <Fold label={t('timeline.earlier', { count: earlier.length })} snapshots={earlier} />}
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

/** A run of polls folded into one row that opens to list each poll's time. */
function Fold({ label, snapshots }: { label: string; snapshots: Snapshot[] }) {
  const [open, setOpen] = useState(false);
  const start = snapshots.at(-1)!.fetchedAt;
  const end = snapshots[0]!.fetchedAt;
  const endLabel = formatDate(start) === formatDate(end) ? formatTime(end) : formatDateTime(end);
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
          {snapshots.map((snapshot) => (
            <div key={snapshot.id}>
              {formatDateTime(snapshot.fetchedAt)}
              <LackingNotes snapshot={snapshot} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function UnchangedCard({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useTranslation();
  const listing = snapshot.listing!;
  const absent = t('timeline.absent');
  return (
    <article className="tl-same" aria-label={t('timeline.pollAt', { time: formatDateTime(snapshot.fetchedAt) })}>
      <span className="tl-same-mark">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M5 12h14" />
        </svg>
        {t('timeline.noChange')}
      </span>
      <p>
        <strong>{listing.title ?? absent}</strong>
        {listing.tagline && ` — ${listing.tagline}`}
      </p>
      <p>{listing.price.text ?? absent}</p>
      <p className="clamped small">{listing.description ?? absent}</p>
      <LackingNotes snapshot={snapshot} />
      <span className="muted small">{t('timeline.summaryNotNeeded')}</span>
    </article>
  );
}

/** One line per field the poll's answer lacked: kept from the poll before when the listing has a value, else just missing. */
function LackingNotes({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useTranslation();
  const { listing, missing } = snapshot;
  return missing.map((field) => {
    const key = field.toLowerCase() as 'title' | 'tagline' | 'description' | 'price';
    const kept = listing !== null && (key === 'price' ? listing.price.text : listing[key]) !== null;
    return (
      <p key={field} className="muted small">
        {t(kept ? 'timeline.lacking.kept' : 'timeline.lacking.empty', { field: t(`timeline.lacking.fields.${key}`) })}
      </p>
    );
  });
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
      {cardFields(snapshot).map((field) => (
        <div key={field.field} className="tl-field">
          <FieldName field={field} />
          {'value' in field ? <PlainValue field={field} /> : <FieldValue change={field} />}
        </div>
      ))}
      <LackingNotes snapshot={snapshot} />
      {!snapshot.listing && <p className="muted small">{t('timeline.noListingFields')}</p>}
    </article>
  );
}

function FieldName({ field }: { field: CardField }) {
  const { t } = useTranslation();
  const changed = !('value' in field);
  return (
    <span className={changed ? 'tl-field-name tl-field-changed' : 'tl-field-name'}>
      {t(`timeline.fields.${field.field}`)}
      {changed && <span className="sr-only"> {t('timeline.changedMark')}</span>}
    </span>
  );
}

/** A field the poll did not change; a description is cut to two lines until it is opened. */
function PlainValue({ field }: { field: Extract<CardField, { value: string | null }> }) {
  const { t } = useTranslation();
  const text = field.value ?? t('timeline.absent');
  if (field.field === 'description') {
    return (
      <div>
        <ClampedText text={text} className="tl-plain" hideLabel={t('timeline.showLess')} />
      </div>
    );
  }
  return <p className={field.field === 'title' ? 'tl-plain tl-plain-title' : 'tl-plain'}>{text}</p>;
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
