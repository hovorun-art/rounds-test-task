import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorCodeOf } from './competitors-api';
import { useAddCompetitor, useCompetitors, useRemoveCompetitor } from './use-competitors';

export function CompetitorListPage() {
  const { t } = useTranslation();
  const competitors = useCompetitors();
  const add = useAddCompetitor();
  const remove = useRemoveCompetitor();
  const [id, setId] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    add.mutate({ id }, { onSuccess: () => setId('') });
  }

  const addError = add.error ? errorCodeOf(add.error) : null;

  return (
    <main>
      <h1>{t('app.name')}</h1>
      <form onSubmit={submit}>
        <label>
          {t('competitors.idLabel')} <input value={id} onChange={(event) => setId(event.target.value)} />
        </label>{' '}
        <button type="submit" disabled={add.isPending}>
          {t('competitors.add')}
        </button>
        {addError && <p role="alert">{t(`competitors.addError.${addError}`)}</p>}
      </form>
      {competitors.isError && <p role="alert">{t('competitors.loadError')}</p>}
      {competitors.data?.length === 0 && <p>{t('competitors.empty')}</p>}
      {competitors.data && competitors.data.length > 0 && (
        <ul aria-label={t('competitors.listLabel')}>
          {competitors.data.map((competitor) => (
            <li key={competitor.id}>
              <span>{competitor.id}</span>{' '}
              <button type="button" onClick={() => remove.mutate(competitor.id)}>
                {t('competitors.remove', { id: competitor.id })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
