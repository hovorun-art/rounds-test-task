import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Competitor, LastPoll } from '@competitor-pulse/contracts';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { testServer } from '../../test-server';
import { CompetitorListPage } from './competitor-list-page';

const CREATED_AT = '2026-12-01T10:00:00.000Z';

function aCompetitor(id: string, lastPoll: LastPoll | null = null): Competitor {
  return { id, createdAt: CREATED_AT, lastPoll };
}

function aPoll(minutesAgo: number, outcome: LastPoll['outcome'], failure: LastPoll['failure'] = null): LastPoll {
  return { fetchedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), outcome, failure };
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

function refuseAdds(status: number, code: string): void {
  testServer.use(
    http.post('/api/competitors', () => HttpResponse.json({ code, message: 'Refused', details: {} }, { status })),
  );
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

describe('CompetitorListPage', () => {
  // The system-runtime scenario: the start page shows the app name.
  it('Web app shows its page', () => {
    serveCompetitors([]);

    renderPage();

    expect(screen.getByRole('heading', { name: 'CompetitorPulse' })).toBeInTheDocument();
  });

  it('Shows tracked competitors', async () => {
    serveCompetitors(['acme-crm', 'orbit-hr']);

    renderPage();

    expect(await listedIds()).toEqual(['acme-crm', 'orbit-hr']);
    expect(screen.getByRole('button', { name: 'Remove acme-crm' })).toBeInTheDocument();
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

  it('Shows the last poll', async () => {
    serveCompetitorList([
      aCompetitor('acme-crm', aPoll(4, 'LISTED')),
      aCompetitor('brightdesk', aPoll(12, 'FAILED', 'TIMEOUT')),
      aCompetitor('orbit-hr'),
      aCompetitor('pipewise', aPoll(7, 'NOT_LISTED')),
    ]);

    renderPage();

    const rows = within(await screen.findByRole('list', { name: 'Tracked competitors' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('OK · 4 minutes ago');
    expect(rows[1]).toHaveTextContent('Failed · 12 minutes ago');
    expect(rows[1]).toHaveTextContent('The listing source did not answer in time.');
    expect(rows[2]).toHaveTextContent('No polls yet');
    expect(rows[3]).toHaveTextContent('Not found (404) · 7 minutes ago');
  });

  it('Shows the list loading and failing', async () => {
    let healthy = false;
    testServer.use(
      http.get('/api/competitors', () =>
        healthy
          ? HttpResponse.json([aCompetitor('acme-crm')])
          : HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 }),
      ),
    );

    renderPage();

    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('The competitors could not be loaded.');
    healthy = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await listedIds()).toEqual(['acme-crm']);
  });

  it('User adds a competitor', async () => {
    serveCompetitors(['orbit-hr']);
    renderPage();
    await listedIds();

    await userEvent.type(screen.getByRole('textbox', { name: 'Competitor id' }), 'acme-crm');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    await expect.poll(listedIds).toEqual(['acme-crm', 'orbit-hr']);
    expect(screen.getByRole('textbox', { name: 'Competitor id' })).toHaveValue('');
  });

  it.each([
    ['acme-crm', 409, 'CONFLICT', 'This competitor is already tracked.'],
    ['acme/crm', 400, 'VALIDATION_FAILED', 'An id cannot be empty, "." or "..", contain "/" or control characters, or be longer than 100 characters.'],
    ['orbit-hr', 500, 'INTERNAL', 'The competitor could not be added.'],
  ])('User sees why an add failed: %s answered %i %s', async (typedId, status, code, message) => {
    serveCompetitors(['acme-crm']);
    refuseAdds(status, code);
    renderPage();
    await listedIds();

    await userEvent.type(screen.getByRole('textbox', { name: 'Competitor id' }), typedId);
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(await listedIds()).toEqual(['acme-crm']);
  });

  it('User removes a competitor', async () => {
    serveCompetitors(['acme-crm', 'orbit-hr']);
    renderPage();
    await listedIds();

    await userEvent.click(screen.getByRole('button', { name: 'Remove acme-crm' }));

    await expect.poll(listedIds).toEqual(['orbit-hr']);
  });

  it('shows the generic message when a failed add has no error body', async () => {
    serveCompetitors(['acme-crm']);
    testServer.use(http.post('/api/competitors', () => new HttpResponse('Bad Gateway', { status: 502 })));
    renderPage();
    await listedIds();

    await userEvent.type(screen.getByRole('textbox', { name: 'Competitor id' }), 'orbit-hr');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The competitor could not be added.');
    expect(await listedIds()).toEqual(['acme-crm']);
  });

  it('removes an id that needs URI encoding', async () => {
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
    testServer.events.removeAllListeners();
  });

  it('shows why the list could not be loaded', async () => {
    testServer.use(
      http.get('/api/competitors', () =>
        HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 }),
      ),
    );

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('The competitors could not be loaded.');
    expect(screen.queryByText('No competitors are tracked yet.')).not.toBeInTheDocument();
  });
});
