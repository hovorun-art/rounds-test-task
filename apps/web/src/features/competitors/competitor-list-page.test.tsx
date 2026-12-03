import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Competitor, LastChange, LastPoll } from '@competitor-pulse/contracts';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { testServer } from '../../test-server';
import { CompetitorListPage } from './competitor-list-page';

const NOW = '2026-12-01T12:00:00.000Z';
const CREATED_AT = '2026-12-01T10:00:00.000Z';

function aCompetitor(id: string, lastPoll: LastPoll | null = null): Competitor {
  return { id, createdAt: CREATED_AT, lastPoll, lastChange: null };
}

function aPoll(minutesAgo: number, outcome: LastPoll['outcome'], failure: LastPoll['failure'] = null): LastPoll {
  return { fetchedAt: new Date(new Date(NOW).getTime() - minutesAgo * 60_000).toISOString(), outcome, failure };
}

/** Serves an in-memory list of competitors, as the server would. */
function serveCompetitorList(competitors: Competitor[]): void {
  let tracked = [...competitors];
  testServer.use(
    http.get('/api/competitors', () => HttpResponse.json(tracked)),
    http.post('/api/competitors', async ({ request }) => {
      const { id } = (await request.json()) as { id: string };
      tracked = [...tracked, aCompetitor(id)].sort((a, b) => a.id.localeCompare(b.id));
      return HttpResponse.json(aCompetitor(id), { status: 201 });
    }),
    http.delete('/api/competitors/:id', ({ params }) => {
      tracked = tracked.filter((competitor) => competitor.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

function serveCompetitors(ids: string[]): void {
  serveCompetitorList(ids.map((id) => aCompetitor(id)));
}

function anErrorResponse(status: number, code: string) {
  return HttpResponse.json({ code, message: 'Refused', details: {} }, { status });
}

function refuseAdds(status: number, code: string): void {
  testServer.use(http.post('/api/competitors', () => anErrorResponse(status, code)));
}

function OpenedTimeline() {
  return <p>Timeline of {useParams().id}</p>;
}

function renderPage(): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <Routes>
            <Route path="/" element={<CompetitorListPage />} />
            <Route path="/competitors/:id" element={<OpenedTimeline />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

async function listedIds(): Promise<string[]> {
  const list = await screen.findByRole('list', { name: 'Tracked competitors' });
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.querySelector('a')?.textContent ?? '');
}

/** The list row of a competitor, found by its id. */
async function rowOf(id: string): Promise<HTMLElement> {
  const link = await screen.findByRole('link', { name: id });
  return link.closest('li')!;
}

async function addCompetitor(id: string): Promise<void> {
  await userEvent.type(screen.getByRole('textbox', { name: 'Competitor id' }), id);
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
}

describe('CompetitorListPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    testServer.events.removeAllListeners();
  });

  it('Shows tracked competitors', async () => {
    serveCompetitors(['acme-crm', 'orbit-hr']);

    renderPage();

    expect(await listedIds()).toEqual(['acme-crm', 'orbit-hr']);
    expect(screen.getByRole('button', { name: 'Remove acme-crm' })).toBeInTheDocument();
  });

  it('shows the date a competitor has been tracked since', async () => {
    serveCompetitors(['acme-crm']);

    renderPage();

    expect(await rowOf('acme-crm')).toHaveTextContent('Dec 1, 2026');
  });

  it('Shows the empty state', async () => {
    serveCompetitors([]);

    renderPage();

    expect(await screen.findByText('No competitors are tracked yet.')).toBeInTheDocument();
  });

  it('An id opens its timeline', async () => {
    serveCompetitors(['acme?crm#1']);
    renderPage();
    await listedIds();

    await userEvent.click(screen.getByRole('link', { name: 'acme?crm#1' }));

    expect(await screen.findByText('Timeline of acme?crm#1')).toBeInTheDocument();
  });

  describe('Shows the last poll', () => {
    it('Shows the last poll', async () => {
      serveCompetitorList([
        aCompetitor('acme-crm', aPoll(4, 'LISTED')),
        aCompetitor('brightdesk', aPoll(12, 'FAILED', 'TIMEOUT')),
        aCompetitor('orbit-hr'),
        aCompetitor('pipewise', aPoll(7, 'NOT_LISTED')),
      ]);

      renderPage();

      expect(await rowOf('acme-crm')).toHaveTextContent('OK · 4 minutes ago');
      expect(await rowOf('brightdesk')).toHaveTextContent('Failed · 12 minutes ago');
      expect(await rowOf('brightdesk')).toHaveTextContent('The listing source did not answer in time.');
      expect(await rowOf('orbit-hr')).toHaveTextContent('No polls yet');
      expect(await rowOf('pipewise')).toHaveTextContent('Not found (404) · 7 minutes ago');
      expect(await rowOf('pipewise')).toHaveTextContent('Listing removed or delisted');
    });

    it('Shows the last poll: a failed poll with no reason is unreadable', async () => {
      serveCompetitorList([aCompetitor('brightdesk', aPoll(12, 'FAILED', null))]);

      renderPage();

      expect(await rowOf('brightdesk')).toHaveTextContent('The listing source answered with something unreadable.');
    });
  });

  describe('Shows the list loading and failing', () => {
    it('shows a loading state while the list loads', () => {
      serveCompetitors(['acme-crm']);

      renderPage();

      expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    });

    it('shows why the list could not be loaded', async () => {
      testServer.use(http.get('/api/competitors', () => anErrorResponse(500, 'INTERNAL')));

      renderPage();

      expect(await screen.findByRole('alert')).toHaveTextContent('The competitors could not be loaded.');
      expect(screen.queryByText('No competitors are tracked yet.')).not.toBeInTheDocument();
    });

    it('loads the list again on Try again', async () => {
      serveCompetitors(['acme-crm']);
      testServer.use(http.get('/api/competitors', () => anErrorResponse(500, 'INTERNAL'), { once: true }));
      renderPage();
      await screen.findByRole('alert');

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await listedIds()).toEqual(['acme-crm']);
    });
  });

  describe('User adds a competitor', () => {
    it('User adds a competitor', async () => {
      serveCompetitors(['orbit-hr']);
      renderPage();
      await listedIds();

      await addCompetitor('acme-crm');

      await expect.poll(listedIds).toEqual(['acme-crm', 'orbit-hr']);
      expect(screen.getByRole('textbox', { name: 'Competitor id' })).toHaveValue('');
    });

    it('disables the Add button while the add is pending', async () => {
      serveCompetitors(['orbit-hr']);
      let finishAdd = () => {};
      const addFinished = new Promise<void>((resolve) => (finishAdd = resolve));
      testServer.use(
        http.post('/api/competitors', async () => {
          await addFinished;
          return HttpResponse.json(aCompetitor('acme-crm'), { status: 201 });
        }),
      );
      renderPage();
      await listedIds();

      await addCompetitor('acme-crm');

      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
      finishAdd();
      await expect.poll(() => screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    });

    it('clears the add error after a later successful add', async () => {
      serveCompetitors(['orbit-hr']);
      testServer.use(http.post('/api/competitors', () => anErrorResponse(409, 'CONFLICT'), { once: true }));
      renderPage();
      await listedIds();
      await addCompetitor('acme-crm');
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Competitor id' })).toHaveAttribute('aria-invalid', 'true');

      await userEvent.click(screen.getByRole('button', { name: 'Add' }));

      await expect.poll(listedIds).toEqual(['acme-crm', 'orbit-hr']);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Competitor id' })).not.toHaveAttribute('aria-invalid');
    });
  });

  describe('User sees why an add failed', () => {
    it.each([
      ['acme-crm', 409, 'CONFLICT', 'This competitor is already tracked.'],
      ['acme/crm', 400, 'VALIDATION_FAILED', 'An id cannot be empty, "." or "..", contain "/" or control characters, or be longer than 100 characters.'],
      ['orbit-hr', 500, 'INTERNAL', 'The competitor could not be added.'],
    ])('User sees why an add failed: %s answered %i %s', async (typedId, status, code, message) => {
      serveCompetitors(['acme-crm']);
      refuseAdds(status, code);
      renderPage();
      await listedIds();

      await addCompetitor(typedId);

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('User sees why an add failed: the answer has no error body', async () => {
      serveCompetitors(['acme-crm']);
      testServer.use(http.post('/api/competitors', () => new HttpResponse('Bad Gateway', { status: 502 })));
      renderPage();
      await listedIds();

      await addCompetitor('orbit-hr');

      expect(await screen.findByRole('alert')).toHaveTextContent('The competitor could not be added.');
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('User sees why an add failed: an already tracked id links to its timeline', async () => {
      serveCompetitors(['acme-crm']);
      refuseAdds(409, 'CONFLICT');
      renderPage();
      await listedIds();
      await addCompetitor('acme-crm');

      await userEvent.click(await screen.findByRole('link', { name: 'Open its timeline' }));

      expect(await screen.findByText('Timeline of acme-crm')).toBeInTheDocument();
    });

    it('User sees why an add failed: the timeline link of an id that needs URI encoding', async () => {
      serveCompetitors(['acme?crm#1']);
      refuseAdds(409, 'CONFLICT');
      renderPage();
      await listedIds();
      await addCompetitor('acme?crm#1');

      await userEvent.click(await screen.findByRole('link', { name: 'Open its timeline' }));

      expect(await screen.findByText('Timeline of acme?crm#1')).toBeInTheDocument();
    });

    it('User sees why an add failed: other refusals have no timeline link', async () => {
      serveCompetitors(['acme-crm']);
      refuseAdds(500, 'INTERNAL');
      renderPage();
      await listedIds();

      await addCompetitor('orbit-hr');

      await screen.findByRole('alert');
      expect(screen.queryByRole('link', { name: 'Open its timeline' })).not.toBeInTheDocument();
    });
  });

  describe('User removes a competitor', () => {
    it('User removes a competitor', async () => {
      serveCompetitors(['acme-crm', 'orbit-hr']);
      renderPage();
      await listedIds();

      await userEvent.click(screen.getByRole('button', { name: 'Remove acme-crm' }));

      await expect.poll(listedIds).toEqual(['orbit-hr']);
    });

    it('User removes a competitor: an id that needs URI encoding', async () => {
      serveCompetitors(['acme?crm#1', 'orbit-hr']);
      const removedPaths: string[] = [];
      testServer.events.on('request:start', ({ request }) => {
        if (request.method === 'DELETE') removedPaths.push(new URL(request.url).pathname);
      });
      renderPage();
      await listedIds();

      await userEvent.click(screen.getByRole('button', { name: 'Remove acme?crm#1' }));

      await expect.poll(listedIds).toEqual(['orbit-hr']);
      expect(removedPaths).toEqual(['/api/competitors/acme%3Fcrm%231']);
    });

    it('User removes a competitor: a failed removal shows why and keeps the competitor', async () => {
      serveCompetitors(['acme-crm', 'orbit-hr']);
      testServer.use(http.delete('/api/competitors/:id', () => anErrorResponse(500, 'INTERNAL')));
      renderPage();
      await listedIds();

      await userEvent.click(screen.getByRole('button', { name: 'Remove acme-crm' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('The competitor could not be removed.');
      expect(await listedIds()).toEqual(['acme-crm', 'orbit-hr']);
    });
  });

  describe('last change', () => {
    function aChangedCompetitor(id: string, hoursAgo: number, lastChange: Partial<LastChange> = {}): Competitor {
      const fetchedAt = new Date(new Date(NOW).getTime() - hoursAgo * 3_600_000).toISOString();
      return {
        ...aCompetitor(id),
        lastChange: {
          fetchedAt,
          summary: `${id} rewrote its pitch`,
          summarySource: 'LLM',
          summaryStatus: 'DONE',
          changes: null,
          ...lastChange,
        },
      };
    }

    it('Marks a change in the last 24 hours', async () => {
      serveCompetitorList([aChangedCompetitor('acme-crm', 3), aChangedCompetitor('orbit-hr', 48)]);

      renderPage();

      const changedRow = within(await rowOf('acme-crm'));
      expect(changedRow.getByText('Changed 3 hours ago')).toBeInTheDocument();
      expect(changedRow.getByText('acme-crm rewrote its pitch')).toBeInTheDocument();
      expect(changedRow.getByText('AI')).toBeInTheDocument();
      const oldRow = within(await rowOf('orbit-hr'));
      expect(oldRow.queryByText(/^Changed/)).not.toBeInTheDocument();
      expect(oldRow.queryByText('orbit-hr rewrote its pitch')).not.toBeInTheDocument();
    });

    it('A code summary row: shows the server text without the AI mark', async () => {
      serveCompetitorList([
        aChangedCompetitor('acme-crm', 3, {
          summary: 'Price changed from $49/mo to $59/mo.',
          summarySource: 'CODE',
          changes: ['PRICE_CHANGED'],
        }),
      ]);

      renderPage();

      const row = within(await rowOf('acme-crm'));
      expect(row.getByText('Changed 3 hours ago')).toBeInTheDocument();
      expect(row.getByText('Price changed from $49/mo to $59/mo.')).toBeInTheDocument();
      expect(row.queryByText('AI')).not.toBeInTheDocument();
    });

    it('Changed in 24h filter', async () => {
      serveCompetitorList([aChangedCompetitor('acme-crm', 3), aChangedCompetitor('orbit-hr', 48), aCompetitor('zen')]);
      renderPage();
      await listedIds();

      const filter = screen.getByRole('button', { name: 'Changed in 24h' });

      await userEvent.click(filter);

      expect(filter).toHaveAttribute('aria-pressed', 'true');
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('Changed in 24h filter: pressing it again shows every competitor', async () => {
      serveCompetitorList([aChangedCompetitor('acme-crm', 3), aChangedCompetitor('orbit-hr', 48), aCompetitor('zen')]);
      renderPage();
      await listedIds();
      const filter = screen.getByRole('button', { name: 'Changed in 24h' });
      await userEvent.click(filter);

      await userEvent.click(filter);

      expect(filter).toHaveAttribute('aria-pressed', 'false');
      expect(await listedIds()).toEqual(['acme-crm', 'orbit-hr', 'zen']);
    });

    it('Changed in 24h filter: says so when no competitor changed in the last 24 hours', async () => {
      serveCompetitorList([aChangedCompetitor('orbit-hr', 48), aCompetitor('zen')]);
      renderPage();
      await listedIds();

      await userEvent.click(screen.getByRole('button', { name: 'Changed in 24h' }));

      expect(await screen.findByText('No competitor changed in the last 24 hours')).toBeInTheDocument();
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    });

    it('Shows "No change yet" for a competitor that never changed', async () => {
      serveCompetitorList([aCompetitor('zen')]);

      renderPage();

      expect(within(await rowOf('zen')).getByText('No change yet')).toBeInTheDocument();
    });

    it('Shows "Summary pending" for a recent change without its summary yet', async () => {
      serveCompetitorList([aChangedCompetitor('acme-crm', 3, { summary: null, summarySource: null, summaryStatus: 'PENDING' })]);

      renderPage();

      expect(within(await rowOf('acme-crm')).getByText('Summary pending')).toBeInTheDocument();
    });
  });
});
