import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { testServer } from '../../test-server';
import { CompetitorListPage } from './competitor-list-page';

const CREATED_AT = '2026-12-01T10:00:00.000Z';

/** Serves an in-memory list of tracked ids, as the server would. */
function serveCompetitors(ids: string[]): void {
  let tracked = [...ids];
  testServer.use(
    http.get('/api/competitors', () => HttpResponse.json(tracked.map((id) => ({ id, createdAt: CREATED_AT })))),
    http.post('/api/competitors', async ({ request }) => {
      const { id } = (await request.json()) as { id: string };
      tracked = [...tracked, id].sort();
      return HttpResponse.json({ id, createdAt: CREATED_AT }, { status: 201 });
    }),
    http.delete('/api/competitors/:id', ({ params }) => {
      tracked = tracked.filter((id) => id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

function refuseAdds(status: number, code: string): void {
  testServer.use(
    http.post('/api/competitors', () => HttpResponse.json({ code, message: 'Refused', details: {} }, { status })),
  );
}

function renderPage(): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <CompetitorListPage />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

async function listedIds(): Promise<string[]> {
  const list = await screen.findByRole('list', { name: 'Tracked competitors' });
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.querySelector('span')?.textContent ?? '');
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
