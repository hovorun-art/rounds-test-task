import type { FailureReason, Listing, Price, PricePoint, Snapshot } from '@competitor-pulse/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { testServer } from '../../test-server';
import { CompetitorTimelinePage } from './competitor-timeline-page';

const SINCE = '2026-02-10T08:00:00.000Z';

function aPrice(text: string, amount: number): Price {
  return { text, amount, currency: 'USD', period: 'MONTH' };
}

function aListing(overrides: Partial<Listing> = {}): Listing {
  return {
    title: 'Acme CRM',
    tagline: 'Simple CRM for small teams',
    description: 'Track deals.',
    price: aPrice('$49/mo', 49),
    ...overrides,
  };
}

/** A finished poll at the given time, listed and unchanged unless overridden. */
function aPoll(fetchedAt: string, overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    id: fetchedAt,
    fetchedAt,
    outcome: 'LISTED',
    changed: false,
    listing: aListing(),
    failure: null,
    previous: null,
    ...overrides,
  };
}

function aFailedPoll(fetchedAt: string, failure: FailureReason): Snapshot {
  return aPoll(fetchedAt, { outcome: 'FAILED', listing: null, failure });
}

function aNotListedPoll(fetchedAt: string): Snapshot {
  return aPoll(fetchedAt, { outcome: 'NOT_LISTED', listing: null });
}

type Served = { polls?: Snapshot[]; prices?: PricePoint[]; lastPollMinutesAgo?: number };

/** Serves the list (for the header), the prices and the polls of `acme-crm`; `changed=true` keeps the changed polls. */
function serveTimeline({ polls = [], prices = [], lastPollMinutesAgo = 4 }: Served = {}): void {
  const lastPoll = { fetchedAt: new Date(Date.now() - lastPollMinutesAgo * 60_000).toISOString(), outcome: 'LISTED', failure: null };
  testServer.use(
    http.get('/api/competitors', () => HttpResponse.json([{ id: 'acme-crm', createdAt: SINCE, lastPoll }])),
    http.get('/api/competitors/acme-crm/prices', () => HttpResponse.json(prices)),
    http.get('/api/competitors/acme-crm/snapshots', ({ request }) =>
      HttpResponse.json(new URL(request.url).searchParams.get('changed') === 'true' ? polls.filter((poll) => poll.changed) : polls),
    ),
  );
}

function renderTimeline(id = 'acme-crm'): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/competitors/${encodeURIComponent(id)}`]}>
          <Routes>
            <Route path="/" element={<p>The list</p>} />
            <Route path="/competitors/:id" element={<CompetitorTimelinePage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

async function pollRows(): Promise<HTMLElement[]> {
  const list = await screen.findByRole('list', { name: 'Polls' });
  return within(list).getAllByRole('listitem');
}

describe('CompetitorTimelinePage', () => {
  it('Header with the current price and its chart', async () => {
    serveTimeline({
      polls: [aPoll('2026-03-05T10:16:00.000Z')],
      prices: [
        { fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) },
        { fetchedAt: '2026-03-01T09:00:00.000Z', price: aPrice('$59/mo', 59) },
      ],
    });

    renderTimeline();

    expect(screen.getByRole('heading', { name: 'acme-crm' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to competitors' })).toHaveAttribute('href', '/');
    expect(await screen.findByText('Tracked since Feb 10, 2026')).toBeInTheDocument();
    expect(await screen.findByText(/Last poll 4 minutes ago/)).toBeInTheDocument();
    expect(await screen.findByText('$59/mo')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Price history' })).toBeInTheDocument();
  });

  it('Polls newest first with times', async () => {
    serveTimeline({
      polls: [
        aFailedPoll('2026-03-05T10:16:00.000Z', 'TIMEOUT'),
        aFailedPoll('2026-03-05T09:16:00.000Z', 'TIMEOUT'),
        aFailedPoll('2026-03-04T08:16:00.000Z', 'TIMEOUT'),
      ],
    });

    renderTimeline();

    const rows = await pollRows();
    expect(rows[0]).toHaveTextContent('Mar 5, 10:16');
    expect(rows[1]).toHaveTextContent('Mar 5, 09:16');
    expect(rows[2]).toHaveTextContent('Mar 4, 08:16');
  });

  it('Unchanged polls are folded', async () => {
    serveTimeline({
      polls: [
        aPoll('2026-03-05T10:16:00.000Z'),
        aPoll('2026-03-05T09:16:00.000Z'),
        aPoll('2026-03-05T08:16:00.000Z'),
      ],
    });
    renderTimeline();

    await userEvent.click(await screen.findByRole('button', { name: /3 polls, no change/ }));

    const row = (await pollRows())[0];
    expect(row).toHaveTextContent('Mar 5, 08:16 – 10:16');
    expect(row).toHaveTextContent('Mar 5, 09:16');
  });

  it('Not-listed polls', async () => {
    serveTimeline({ polls: [aNotListedPoll('2026-03-05T10:16:00.000Z'), aNotListedPoll('2026-03-05T09:16:00.000Z')] });

    renderTimeline();

    const rows = await pollRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('2 polls · listing still not found (404)');
  });

  it('A change shows before and after', async () => {
    serveTimeline({
      polls: [
        aPoll('2026-03-05T10:16:00.000Z', {
          changed: true,
          listing: aListing({ tagline: 'Simple CRM for every team', price: aPrice('$59/mo', 59) }),
          previous: { outcome: 'LISTED', listing: aListing() },
        }),
      ],
    });

    renderTimeline();

    const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
    expect(within(change).getByText('small teams').tagName).toBe('DEL');
    expect(within(change).getByText('every team').tagName).toBe('INS');
    expect(within(change).getByText('$49/mo').tagName).toBe('DEL');
    expect(within(change).getByText('$59/mo').tagName).toBe('INS');
    expect(within(change).queryByText('Title')).not.toBeInTheDocument();
  });

  it('A failed poll shows its reason', async () => {
    serveTimeline({ polls: [aFailedPoll('2026-03-05T10:16:00.000Z', 'RATE_LIMITED')] });

    renderTimeline();

    const row = (await pollRows())[0];
    expect(row).toHaveTextContent('Poll failed');
    expect(row).toHaveTextContent('Rate limited by the listing source (HTTP 429).');
  });

  it('Changes only', async () => {
    serveTimeline({
      polls: [
        aPoll('2026-03-05T10:16:00.000Z', {
          changed: true,
          listing: aListing({ price: aPrice('$59/mo', 59) }),
          previous: { outcome: 'LISTED', listing: aListing() },
        }),
        aPoll('2026-03-05T09:16:00.000Z'),
      ],
    });
    renderTimeline();
    await screen.findByText('1 poll, no change');

    await userEvent.click(screen.getByRole('button', { name: 'Changes only' }));

    await expect.poll(() => screen.queryByText('1 poll, no change')).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Change at Mar 5, 10:16' })).toBeInTheDocument();
  });

  it('Older polls', async () => {
    const newestPage = Array.from({ length: 100 }, (_, minute) =>
      aFailedPoll(new Date(Date.UTC(2026, 2, 5, 12, 0) - minute * 60_000).toISOString(), 'TIMEOUT'),
    );
    const oldestOfNewest = newestPage.at(-1)!.fetchedAt;
    const requestedBefore: (string | null)[] = [];
    serveTimeline({ polls: newestPage });
    testServer.use(
      http.get('/api/competitors/acme-crm/snapshots', ({ request }) => {
        const before = new URL(request.url).searchParams.get('before');
        requestedBefore.push(before);
        return HttpResponse.json(before ? [aFailedPoll('2026-03-01T08:00:00.000Z', 'UNREACHABLE')] : newestPage);
      }),
    );
    renderTimeline();

    await userEvent.click(await screen.findByRole('button', { name: 'Load older polls' }));

    expect(await screen.findByText('The listing source could not be reached.')).toBeInTheDocument();
    expect(requestedBefore).toEqual([null, oldestOfNewest]);
    expect(screen.queryByRole('button', { name: 'Load older polls' })).not.toBeInTheDocument();
  });

  describe('Timeline states', () => {
    it('shows the id and a loading state while the timeline loads', () => {
      serveTimeline();

      renderTimeline();

      expect(screen.getByRole('heading', { name: 'acme-crm' })).toBeInTheDocument();
      expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    });

    it('shows that there are no polls yet', async () => {
      serveTimeline({ polls: [] });

      renderTimeline();

      expect(await screen.findByText('No polls yet')).toBeInTheDocument();
    });

    it('shows a load error with a way to try again', async () => {
      let healthy = false;
      serveTimeline({ polls: [aFailedPoll('2026-03-05T10:16:00.000Z', 'TIMEOUT')] });
      testServer.use(
        http.get('/api/competitors/acme-crm/snapshots', () =>
          healthy
            ? HttpResponse.json([aFailedPoll('2026-03-05T10:16:00.000Z', 'TIMEOUT')])
            : HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 }),
        ),
      );
      renderTimeline();

      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the timeline');
      healthy = true;
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('Poll failed')).toBeInTheDocument();
    });

    it('shows that the competitor is not tracked', async () => {
      testServer.use(
        http.get('/api/competitors', () => HttpResponse.json([])),
        http.get('/api/competitors/acme-cmr/prices', () => HttpResponse.json({ code: 'NOT_FOUND', message: 'No', details: {} }, { status: 404 })),
        http.get('/api/competitors/acme-cmr/snapshots', () => HttpResponse.json({ code: 'NOT_FOUND', message: 'No', details: {} }, { status: 404 })),
      );

      renderTimeline('acme-cmr');

      expect(await screen.findByText('No competitor “acme-cmr”')).toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: 'Back to competitors' }).length).toBeGreaterThan(0);
    });
  });
});
