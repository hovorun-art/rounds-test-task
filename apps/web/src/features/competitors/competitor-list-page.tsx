import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AppShell } from '../../app-shell';
import { formatDate } from '../../time';
import { errorCodeOf } from './competitors-api';
import { isChangedInDay, LastChangeCell } from './last-change-cell';
import { LastPollCell } from './last-poll-cell';
import { useAddCompetitor, useCompetitors, useRemoveCompetitor } from './use-competitors';

export function CompetitorListPage() {
  const { t } = useTranslation();
  const competitors = useCompetitors();
  const add = useAddCompetitor();
  const remove = useRemoveCompetitor();
  const [id, setId] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    add.mutate({ id }, { onSuccess: () => setId('') });
  }

  const addError = add.error ? errorCodeOf(add.error) : null;
  const tracked = competitors.data ?? [];
  const shown = onlyChanged ? tracked.filter((competitor) => isChangedInDay(competitor.lastChange)) : tracked;

  return (
    <AppShell>
      <div className="page-title">
        <h2>{t('competitors.title')}</h2>
        {competitors.data && <p className="muted">{t('competitors.tracked', { count: competitors.data.length })}</p>}
      </div>
      <form className="card add-form" onSubmit={submit}>
        <label htmlFor="competitor-id">{t('competitors.idLabel')}</label>
        <div className="add-form-row">
          <input
            id="competitor-id"
            className={addError ? 'input input-error' : 'input'}
            value={id}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={addError ? true : undefined}
            onChange={(event) => setId(event.target.value)}
          />
          <button type="submit" className="button-primary" disabled={add.isPending}>
            {t('competitors.add')}
          </button>
        </div>
        {addError ? (
          <p role="alert" className="form-error">
            {t(`competitors.addError.${addError}`)}
            {addError === 'CONFLICT' && (
              <>
                {' '}
                <Link to={`/competitors/${encodeURIComponent(add.variables!.id)}`}>{t('competitors.addError.openTimeline')}</Link>
              </>
            )}
          </p>
        ) : (
          <p className="muted small">{t('competitors.idHint')}</p>
        )}
      </form>
      {competitors.isPending && <ListSkeleton />}
      {competitors.isError && (
        <div role="alert" className="card state-card">
          <p className="state-title">{t('competitors.loadError')}</p>
          <button type="button" className="button" onClick={() => competitors.refetch()}>
            {t('app.tryAgain')}
          </button>
        </div>
      )}
      {competitors.data?.length === 0 && (
        <div className="card state-card">
          <p className="state-title">{t('competitors.empty')}</p>
          <p className="muted">{t('competitors.emptyHint')}</p>
        </div>
      )}
      {competitors.data && competitors.data.length > 0 && (
        <section className="card list-card">
          <h3 className="list-title">{t('competitors.listLabel')}</h3>
          {remove.isError && (
            <p role="alert" className="form-error">
              {t('competitors.removeError')}
            </p>
          )}
          <div className="list-filter segmented">
            <button
              type="button"
              aria-pressed={onlyChanged}
              onClick={() => setOnlyChanged(!onlyChanged)}
            >
              {t('competitors.changedFilter')}
            </button>
          </div>
          <div className="row list-head" aria-hidden="true">
            <span>{t('competitors.columns.competitor')}</span>
            <span>{t('competitors.columns.since')}</span>
            <span>{t('competitors.columns.lastChange')}</span>
            <span>{t('competitors.columns.lastPoll')}</span>
            <span />
          </div>
          {onlyChanged && shown.length === 0 && <p className="muted">{t('competitors.noneChanged')}</p>}
          <ul className="list" aria-label={t('competitors.listLabel')}>
            {shown.map((competitor) => (
              <li key={competitor.id} className="row list-item">
                <Link className="competitor-link" to={`/competitors/${encodeURIComponent(competitor.id)}`}>
                  {competitor.id}
                </Link>
                <span className="small">{formatDate(competitor.createdAt)}</span>
                <div className="poll-cell small">
                  <LastChangeCell lastChange={competitor.lastChange} />
                </div>
                <div className="poll-cell small">
                  <LastPollCell lastPoll={competitor.lastPoll} />
                </div>
                <button
                  type="button"
                  className="button-quiet"
                  aria-label={t('competitors.remove', { id: competitor.id })}
                  title={t('competitors.removeHint')}
                  onClick={() => remove.mutate(competitor.id)}
                >
                  {t('competitors.removeLabel')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </AppShell>
  );
}

function ListSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t('app.loading')} className="card skeleton">
      <span className="skeleton-bar" style={{ width: '46%' }} />
      <span className="skeleton-bar" style={{ width: '30%' }} />
      <span className="skeleton-bar" style={{ width: '58%' }} />
    </div>
  );
}
