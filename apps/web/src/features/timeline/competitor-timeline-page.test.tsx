import type { CurrentListing, FailureReason, Listing, Price, PricePoint, Snapshot } from '@competitor-pulse/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { testServer } from '../../test-server';
import { CompetitorTimelinePage } from './competitor-timeline-page';

const NOW = '2026-03-06T12:00:00.000Z';
const SINCE = '2026-02-10T08:00:00.000Z';
const NO_PRICE: Price = { text: null, amount: null, currency: null, period: null };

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
/** The top-level copy of a poll's listing fields, as the server sends it. */
function flatFields(listing: Listing | null) {
  return {
    title: listing?.title ?? null,
    tagline: listing?.tagline ?? null,
    price: listing?.price.text ?? null,
    description: listing?.description ?? null,
  };
}

function aPoll(fetchedAt: string, overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    id: fetchedAt,
    fetchedAt,
    outcome: 'LISTED',
    changed: false,
    listing: aListing(),
    missing: [],
    failure: null,
    previous: null,
    summary: null,
    summarySource: null,
    summaryStatus: null,
    changes: null,
    ...overrides,
    ...flatFields(overrides.listing === undefined ? aListing() : overrides.listing),
  };
}

function aFailedPoll(fetchedAt: string, failure: FailureReason | null): Snapshot {
  return aPoll(fetchedAt, { outcome: 'FAILED', listing: null, failure });
}

function aNotListedPoll(fetchedAt: string): Snapshot {
  return aPoll(fetchedAt, { outcome: 'NOT_LISTED', listing: null });
}

/** A changed poll: `listing` is what the poll found, the poll before it found `before`. */
function aChangedPoll(fetchedAt: string, listing: Listing | null, before: Listing | null = aListing()): Snapshot {
  return aPoll(fetchedAt, {
    changed: true,
    outcome: listing ? 'LISTED' : 'NOT_LISTED',
    listing,
    previous: { outcome: before ? 'LISTED' : 'NOT_LISTED', listing: before },
  });
}

const NO_CURRENT_LISTING: CurrentListing = {
  listing: null,
  listedAt: null,
  since: { title: null, tagline: null, description: null, price: null },
  lastPoll: null,
  notListed: null,
};

const A_CURRENT_LISTING: CurrentListing = {
  ...NO_CURRENT_LISTING,
  listing: aListing(),
  listedAt: '2026-03-06T11:46:00.000Z',
  since: { title: SINCE, tagline: SINCE, description: SINCE, price: SINCE },
  lastPoll: { fetchedAt: '2026-03-06T11:46:00.000Z', outcome: 'LISTED', failure: null },
};

type Served = {
  current?: CurrentListing;
  polls?: Snapshot[];
  prices?: PricePoint[];
  lastPollMinutesAgo?: number;
  lastPollOutcome?: Snapshot['outcome'];
};

/** Serves the list (for the header), the prices and the polls of `acme-crm`; `changed=true` keeps the changed polls. */
function serveTimeline({ current = NO_CURRENT_LISTING, polls = [], prices = [], lastPollMinutesAgo = 4, lastPollOutcome = 'LISTED' }: Served = {}): void {
  const fetchedAt = new Date(new Date(NOW).getTime() - lastPollMinutesAgo * 60_000).toISOString();
  const lastPoll = { fetchedAt, outcome: lastPollOutcome, failure: null };
  testServer.use(
    http.get('/api/competitors', () => HttpResponse.json([{ id: 'acme-crm', createdAt: SINCE, lastPoll, lastChange: null }])),
    http.get('/api/competitors/acme-crm/current', () => HttpResponse.json(current)),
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

function anInternalErrorResponse() {
  return HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 });
}

function aNotFoundResponse() {
  return HttpResponse.json({ code: 'NOT_FOUND', message: 'No', details: {} }, { status: 404 });
}

describe('CompetitorTimelinePage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Header with the current price and its chart', () => {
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
      expect(await screen.findByText('Last poll 4 minutes ago · OK')).toBeInTheDocument();
      expect(await screen.findByText('$59/mo')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Price history' })).toBeInTheDocument();
    });

    it('shows the current listing card above the price chart', async () => {
      serveTimeline({ current: A_CURRENT_LISTING, prices: [{ fetchedAt: SINCE, price: aPrice('$49/mo', 49) }] });

      renderTimeline();

      const card = await screen.findByRole('heading', { name: 'Current listing' });
      const chart = await screen.findByRole('img', { name: 'Price history' });
      expect(card.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it.each<[Snapshot['outcome'], string]>([
      ['FAILED', 'Last poll 4 minutes ago · Failed'],
      ['NOT_LISTED', 'Last poll 4 minutes ago · Not found (404)'],
    ])('shows the status of the last poll: %s', async (lastPollOutcome, expected) => {
      serveTimeline({ lastPollOutcome });

      renderTimeline();

      expect(await screen.findByText(expected)).toBeInTheDocument();
    });

    it('shows how much the price changed and since when', async () => {
      serveTimeline({
        prices: [
          { fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) },
          { fetchedAt: '2026-03-01T09:00:00.000Z', price: aPrice('$59/mo', 59) },
        ],
      });

      renderTimeline();

      expect(await screen.findByText('+$20 since Mar 1')).toBeInTheDocument();
    });

    it('shows no price change for a price that never changed', async () => {
      serveTimeline({ prices: [{ fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) }] });

      renderTimeline();

      expect(await screen.findByText('$39/mo')).toBeInTheDocument();
      expect(screen.queryByText(/\d since /)).not.toBeInTheDocument();
    });

    it('labels the ends of the price chart with their dates', async () => {
      serveTimeline({
        prices: [
          { fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) },
          { fetchedAt: '2026-03-01T09:00:00.000Z', price: aPrice('$59/mo', 59) },
        ],
      });

      renderTimeline();

      const chart = await screen.findByRole('img', { name: 'Price history' });
      expect(within(chart).getByText('Feb 10')).toBeInTheDocument();
      expect(within(chart).getByText('Mar 1')).toBeInTheDocument();
    });

    it('says the price is not listed when the last price point has no price', async () => {
      serveTimeline({
        prices: [
          { fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) },
          { fetchedAt: '2026-03-01T09:00:00.000Z', price: null },
        ],
      });

      renderTimeline();

      expect(await screen.findByText('Not listed')).toBeInTheDocument();
    });

    it('says the price is not set when the listing is there but has no price text', async () => {
      serveTimeline({ prices: [{ fetchedAt: '2026-03-01T09:00:00.000Z', price: NO_PRICE }] });

      renderTimeline();

      expect(await screen.findByText('Not set')).toBeInTheDocument();
      expect(screen.queryByText('Not listed')).not.toBeInTheDocument();
    });

    it('marks a point that is not listed in the price chart', async () => {
      serveTimeline({
        prices: [
          { fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) },
          { fetchedAt: '2026-03-01T09:00:00.000Z', price: null },
        ],
      });

      renderTimeline();

      const chart = await screen.findByRole('img', { name: 'Price history' });
      expect(within(chart).getByText('404')).toBeInTheDocument();
    });

    it('labels the price chart with one date when there is a single price point', async () => {
      serveTimeline({ prices: [{ fetchedAt: '2026-02-10T09:00:00.000Z', price: aPrice('$39/mo', 39) }] });

      renderTimeline();

      const chart = await screen.findByRole('img', { name: 'Price history' });
      expect(within(chart).getAllByText(/^[A-Z][a-z]{2} \d+$/)).toHaveLength(1);
      expect(within(chart).getByText('Feb 10')).toBeInTheDocument();
    });

    it('shows the polls and no price card when the prices cannot be loaded', async () => {
      serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z')] });
      testServer.use(http.get('/api/competitors/acme-crm/prices', anInternalErrorResponse));

      renderTimeline();

      expect(await pollRows()).toHaveLength(1);
      expect(screen.queryByRole('heading', { name: 'Price' })).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Price history' })).not.toBeInTheDocument();
    });

    it('shows no price card when there are no price points', async () => {
      serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z')], prices: [] });

      renderTimeline();

      await pollRows();
      expect(screen.queryByRole('heading', { name: 'Price' })).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Price history' })).not.toBeInTheDocument();
    });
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

  it('Unchanged polls show the newest listing', async () => {
    serveTimeline({
      polls: [aPoll('2026-03-05T10:16:00.000Z'), aPoll('2026-03-05T09:16:00.000Z'), aPoll('2026-03-05T08:16:00.000Z')],
    });

    renderTimeline();

    const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
    expect(card).toHaveTextContent('No change since previous poll');
    expect(card).toHaveTextContent('Acme CRM — Simple CRM for small teams');
    expect(within(card).getByText('$49/mo')).toBeInTheDocument();
    expect(within(card).getByText('Track deals.')).toHaveClass('clamped');
    expect(card).toHaveTextContent('Summary not needed');
    expect((await pollRows())[0]).toHaveTextContent('Mar 5, 10:16');
  });

  it('shows the fields an unchanged poll has no value for as not set', async () => {
    serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z', { listing: aListing({ title: null, tagline: null, description: null, price: NO_PRICE }) })] });

    renderTimeline();

    const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
    expect(card).not.toHaveTextContent('—');
    expect(within(card).getAllByText('Not set')).toHaveLength(3);
  });

  describe('Unchanged polls are folded', () => {
    const threeUnchangedPolls = [aPoll('2026-03-05T10:16:00.000Z'), aPoll('2026-03-05T09:16:00.000Z'), aPoll('2026-03-05T08:16:00.000Z')];

    it('Unchanged polls are folded: the earlier polls fold below the newest one', async () => {
      serveTimeline({ polls: threeUnchangedPolls });

      renderTimeline();

      const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
      const fold = screen.getByRole('button', { name: /2 earlier polls, same listing/ });
      expect(card.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(fold).toHaveTextContent('Mar 5, 08:16 – 09:16');
      expect(fold).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('Mar 5, 09:16')).not.toBeInTheDocument();
    });

    it('Unchanged polls are folded: opening the fold lists each earlier poll', async () => {
      serveTimeline({ polls: threeUnchangedPolls });
      renderTimeline();
      const fold = await screen.findByRole('button', { name: /2 earlier polls, same listing/ });

      await userEvent.click(fold);

      const row = (await pollRows())[0]!;
      expect(fold).toHaveAttribute('aria-expanded', 'true');
      expect(within(row).getByText('Mar 5, 09:16')).toBeInTheDocument();
      expect(within(row).getByText('Mar 5, 08:16')).toBeInTheDocument();
    });

    it('shows the date on both ends of a run across two days', async () => {
      serveTimeline({
        polls: [aPoll('2026-03-05T10:16:00.000Z'), aPoll('2026-03-05T00:16:00.000Z'), aPoll('2026-03-04T22:16:00.000Z')],
      });
      renderTimeline();

      await userEvent.click(await screen.findByRole('button', { name: /2 earlier polls, same listing/ }));

      const row = (await pollRows())[0]!;
      expect(row).toHaveTextContent('Mar 4, 22:16 – Mar 5, 00:16');
      expect(within(row).getByText('Mar 5, 00:16')).toBeInTheDocument();
      expect(within(row).getByText('Mar 4, 22:16')).toBeInTheDocument();
    });

    it('reads in the singular for one earlier poll', async () => {
      serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z'), aPoll('2026-03-05T09:16:00.000Z')] });

      renderTimeline();

      expect(await screen.findByRole('button', { name: /1 earlier poll, same listing/ })).toBeInTheDocument();
    });
  });

  it('A kept field is named', async () => {
    serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z', { missing: ['TAGLINE'] })] });

    renderTimeline();

    const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
    expect(card).toHaveTextContent('Acme CRM — Simple CRM for small teams');
    expect(within(card).getByText('tagline missing from the answer, kept from the previous poll')).toBeInTheDocument();
  });

  it('A lacking field with no value is named', async () => {
    serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z', { missing: ['TAGLINE'], listing: aListing({ tagline: null }) })] });

    renderTimeline();

    const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
    expect(within(card).getByText('tagline missing from the answer')).toBeInTheDocument();
  });

  it('Each lacking field is named on its own line', async () => {
    serveTimeline({
      polls: [
        aPoll('2026-03-05T10:16:00.000Z', {
          missing: ['TITLE', 'DESCRIPTION', 'PRICE'],
          listing: aListing({ description: null }),
        }),
      ],
    });

    renderTimeline();

    const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
    expect(within(card).getByText('title missing from the answer, kept from the previous poll')).toBeInTheDocument();
    expect(within(card).getByText('description missing from the answer')).toBeInTheDocument();
    expect(within(card).getByText('price missing from the answer, kept from the previous poll')).toBeInTheDocument();
  });

  it('A lacking price with no value is named', async () => {
    serveTimeline({
      polls: [aPoll('2026-03-05T10:16:00.000Z', { missing: ['PRICE'], listing: aListing({ price: NO_PRICE }) })],
    });

    renderTimeline();

    const card = await screen.findByRole('article', { name: 'Poll at Mar 5, 10:16, no change' });
    expect(within(card).getByText('price missing from the answer')).toBeInTheDocument();
  });

  it('A removal after lacking polls', async () => {
    serveTimeline({
      polls: [{ ...aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ tagline: null })), missing: ['TAGLINE'] }],
    });

    renderTimeline();

    const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
    expect(within(change).getByText('Simple CRM for small teams').tagName).toBe('DEL');
    expect(within(change).getByText('tagline missing from the answer')).toBeInTheDocument();
  });

  it('Lacking fields do not break the fold', async () => {
    serveTimeline({
      polls: [
        aPoll('2026-03-05T10:16:00.000Z'),
        aPoll('2026-03-05T09:16:00.000Z', { missing: ['TAGLINE'] }),
        aPoll('2026-03-05T08:16:00.000Z'),
      ],
    });

    renderTimeline();

    await userEvent.click(await screen.findByRole('button', { name: /2 earlier polls, same listing/ }));

    const row = (await pollRows())[0]!;
    expect(within(row).getByText('Mar 5, 09:16')).toHaveTextContent('tagline missing from the answer, kept from the previous poll');
    expect(within(row).getByText('Mar 5, 08:16')).not.toHaveTextContent('missing');
  });

  it('A single unchanged poll has no fold', async () => {
    serveTimeline({
      polls: [
        aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ price: aPrice('$59/mo', 59) })),
        aPoll('2026-03-05T09:16:00.000Z'),
        aChangedPoll('2026-03-05T08:16:00.000Z', aListing(), aListing({ price: aPrice('$39/mo', 39) })),
      ],
    });

    renderTimeline();

    expect(await screen.findByRole('article', { name: 'Poll at Mar 5, 09:16, no change' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /earlier poll/ })).not.toBeInTheDocument();
  });

  it('Not-listed polls', async () => {
    serveTimeline({ polls: [aNotListedPoll('2026-03-05T10:16:00.000Z'), aNotListedPoll('2026-03-05T09:16:00.000Z')] });

    renderTimeline();

    const rows = await pollRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('2 polls · listing still not found (404)');
  });

  it('A single not-listed poll reads in the singular', async () => {
    serveTimeline({ polls: [aNotListedPoll('2026-03-05T10:16:00.000Z')] });

    renderTimeline();

    expect((await pollRows())[0]).toHaveTextContent('1 poll · listing still not found (404)');
  });

  describe('A change shows before and after', () => {
    it('A change shows before and after', async () => {
      serveTimeline({
        polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ tagline: 'Simple CRM for every team', price: aPrice('$59/mo', 59) }))],
      });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('small teams').tagName).toBe('DEL');
      expect(within(change).getByText('every team').tagName).toBe('INS');
      expect(within(change).getByText('$49/mo').tagName).toBe('DEL');
      expect(within(change).getByText('$59/mo').tagName).toBe('INS');
    });

    it('A change shows the whole listing', async () => {
      serveTimeline({ polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ tagline: 'Simple CRM for every team' }))] });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('Acme CRM').tagName).toBe('P');
      expect(within(change).getByText('$49/mo').tagName).toBe('P');
      expect(within(change).getByText('Track deals.').tagName).toBe('P');
      const marked = within(change).getAllByText('(changed)');
      expect(marked).toHaveLength(1);
      expect(marked[0]!.parentElement).toHaveTextContent('Tagline (changed)');
    });

    it('shows every field plain for a change with no poll before it', async () => {
      serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z', { changed: true, previous: null })] });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('Acme CRM')).toBeInTheDocument();
      expect(within(change).getByText('$49/mo')).toBeInTheDocument();
      expect(within(change).queryByText('(changed)')).not.toBeInTheDocument();
      expect(within(change).queryByText('Status')).not.toBeInTheDocument();
    });

    it('Unchanged description is cut', async () => {
      serveTimeline({ polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ tagline: 'Simple CRM for every team' }))] });
      renderTimeline();
      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('Track deals.')).toHaveClass('clamped');

      await userEvent.click(within(change).getByRole('button', { name: 'Show full description' }));

      expect(within(change).getByText('Track deals.')).not.toHaveClass('clamped');
      expect(within(change).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    });

    it('hides the full unchanged description again', async () => {
      serveTimeline({ polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ tagline: 'Simple CRM for every team' }))] });
      renderTimeline();
      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      await userEvent.click(within(change).getByRole('button', { name: 'Show full description' }));

      await userEvent.click(within(change).getByRole('button', { name: 'Show less' }));

      expect(within(change).getByText('Track deals.')).toHaveClass('clamped');
      expect(within(change).getByRole('button', { name: 'Show full description' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('shows an unchanged field without a value as not set on a change card', async () => {
      serveTimeline({
        polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ title: null, tagline: 'Simple CRM for every team' }), aListing({ title: null }))],
      });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      const notSet = within(change).getByText('Not set');
      expect(notSet.tagName).toBe('P');
      expect(notSet.parentElement).toHaveTextContent('TitleNot set');
    });

    it('A change to not listed', async () => {
      serveTimeline({ polls: [aChangedPoll('2026-03-05T10:16:00.000Z', null)] });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('OK').tagName).toBe('DEL');
      expect(within(change).getByText('Not found (404)').tagName).toBe('INS');
      expect(change).toHaveTextContent('No listing fields: the source returned 404 for this poll.');
      expect(within(change).queryByText('Title')).not.toBeInTheDocument();
    });

    it('A change back to listed', async () => {
      serveTimeline({ polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing(), null)] });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('Not found (404)').tagName).toBe('DEL');
      expect(within(change).getByText('OK').tagName).toBe('INS');
      expect(within(change).getByText('Acme CRM')).toBeInTheDocument();
      expect(within(change).getByText('Simple CRM for small teams')).toBeInTheDocument();
      expect(within(change).getByText('$49/mo')).toBeInTheDocument();
      expect(within(change).getByText('Track deals.')).toBeInTheDocument();
      expect(change).not.toHaveTextContent('No listing fields');
    });

    it('An LLM summary line: shows the text with the AI mark next to the field diff', async () => {
      const changed = aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ price: aPrice('$59/mo', 59) }));
      serveTimeline({
        polls: [{ ...changed, summary: 'Acme raised its monthly price.', summarySource: 'LLM', summaryStatus: 'DONE', changes: null }],
      });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('Acme raised its monthly price.')).toBeInTheDocument();
      expect(within(change).getByText('AI')).toBeInTheDocument();
      expect(within(change).getByText('$59/mo').tagName).toBe('INS');
    });

    it('shows a price that went away as not set', async () => {
      serveTimeline({ polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ price: NO_PRICE }))] });

      renderTimeline();

      const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
      expect(within(change).getByText('$49/mo').tagName).toBe('DEL');
      expect(within(change).getByText('Not set').tagName).toBe('INS');
    });

    describe('a long description change', () => {
      const before = 'Acme CRM is the simple CRM for small teams. Track deals, log calls and see your pipeline at a glance. Import contacts from a CSV.';
      const after = 'Acme CRM uses AI to score every lead. Track deals, log calls and see your pipeline at a glance. Import contacts from a CSV.';

      it('shows only the words around the change, and the full description on request', async () => {
        serveTimeline({
          polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ description: after }), aListing({ description: before }))],
        });
        renderTimeline();
        const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
        expect(change).toHaveTextContent('Track deals, log calls and see your pipeline …');
        expect(change).not.toHaveTextContent('Import contacts from a CSV.');

        await userEvent.click(within(change).getByRole('button', { name: 'Show full description' }));

        expect(change).toHaveTextContent('Import contacts from a CSV.');
        expect(within(change).getByRole('button', { name: 'Hide full description' })).toHaveAttribute('aria-expanded', 'true');
      });

      it('hides the full description again', async () => {
        serveTimeline({
          polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ description: after }), aListing({ description: before }))],
        });
        renderTimeline();
        const change = await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
        await userEvent.click(within(change).getByRole('button', { name: 'Show full description' }));

        await userEvent.click(within(change).getByRole('button', { name: 'Hide full description' }));

        expect(change).not.toHaveTextContent('Import contacts from a CSV.');
      });

      it('has no toggle for a short description change', async () => {
        serveTimeline({
          polls: [aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ description: 'Track every deal.' }), aListing({ description: 'Track deals.' }))],
        });

        renderTimeline();

        await screen.findByRole('article', { name: 'Change at Mar 5, 10:16' });
        expect(screen.queryByRole('button', { name: /full description/ })).not.toBeInTheDocument();
      });
    });
  });

  describe('A failed poll shows its reason', () => {
    it.each<[FailureReason, string]>([
      ['TIMEOUT', 'The listing source did not answer in time.'],
      ['UNREACHABLE', 'The listing source could not be reached.'],
      ['ERROR_STATUS', 'The listing source answered with an error.'],
      ['UNREADABLE', 'The listing source answered with something unreadable.'],
      ['RATE_LIMITED', 'Rate limited by the listing source (HTTP 429).'],
      ['INTERRUPTED', 'The poll was interrupted by a server restart.'],
    ])('A failed poll shows its reason: %s', async (failure, reason) => {
      serveTimeline({ polls: [aFailedPoll('2026-03-05T10:16:00.000Z', failure)] });

      renderTimeline();

      const row = (await pollRows())[0]!;
      expect(row).toHaveTextContent('Poll failed');
      expect(row).toHaveTextContent(reason);
    });

    it('A failed poll shows its reason: an unreadable one when the poll has no reason', async () => {
      serveTimeline({ polls: [aFailedPoll('2026-03-05T10:16:00.000Z', null)] });

      renderTimeline();

      expect((await pollRows())[0]).toHaveTextContent('The listing source answered with something unreadable.');
    });
  });

  describe('Changes only', () => {
    const changedAndUnchanged = [
      aChangedPoll('2026-03-05T10:16:00.000Z', aListing({ price: aPrice('$59/mo', 59) })),
      aPoll('2026-03-05T09:16:00.000Z', { previous: null }),
    ];

    it('Changes only', async () => {
      serveTimeline({ polls: changedAndUnchanged });
      renderTimeline();
      await screen.findByText('No change since previous poll');
      expect(screen.getByRole('button', { name: 'All polls' })).toHaveAttribute('aria-pressed', 'true');

      await userEvent.click(screen.getByRole('button', { name: 'Changes only' }));

      await expect.poll(() => screen.queryByText('No change since previous poll')).not.toBeInTheDocument();
      expect(screen.getByRole('article', { name: 'Change at Mar 5, 10:16' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Changes only' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'All polls' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('shows that nothing changed when no poll changed', async () => {
      serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z')] });
      renderTimeline();
      await screen.findByText('No change since previous poll');

      await userEvent.click(screen.getByRole('button', { name: 'Changes only' }));

      expect(await screen.findByText('No changes yet')).toBeInTheDocument();
    });

    it('shows every poll again on All polls', async () => {
      serveTimeline({ polls: [aPoll('2026-03-05T10:16:00.000Z')] });
      renderTimeline();
      await userEvent.click(await screen.findByRole('button', { name: 'Changes only' }));
      await screen.findByText('No changes yet');

      await userEvent.click(screen.getByRole('button', { name: 'All polls' }));

      expect(await screen.findByText('No change since previous poll')).toBeInTheDocument();
    });
  });

  describe('Older polls', () => {
    /** The finish time of the oldest poll of `aFullPage()`: 99 minutes before its newest, at 12:00. */
    const OLDEST_OF_FULL_PAGE = '2026-03-05T10:21:00.000Z';

    function aFullPage(): Snapshot[] {
      return Array.from({ length: 100 }, (_, minute) =>
        aFailedPoll(new Date(Date.UTC(2026, 2, 5, 12, 0) - minute * 60_000).toISOString(), 'TIMEOUT'),
      );
    }

    /** Serves a full page, and one older failed poll to whoever asks for polls `before` it; logs every request's query. */
    function serveOlderPoll(requested: URLSearchParams[]): void {
      const newestPage = aFullPage();
      serveTimeline({ polls: newestPage });
      testServer.use(
        http.get('/api/competitors/acme-crm/snapshots', ({ request }) => {
          const params = new URL(request.url).searchParams;
          requested.push(params);
          return HttpResponse.json(params.has('before') ? [aFailedPoll('2026-03-01T08:00:00.000Z', 'UNREACHABLE')] : newestPage);
        }),
      );
    }

    it('Older polls', async () => {
      serveOlderPoll([]);
      renderTimeline();

      await userEvent.click(await screen.findByRole('button', { name: 'Load older polls' }));

      await screen.findByText('The listing source could not be reached.');
      const rows = await pollRows();
      expect(rows).toHaveLength(101);
      expect(rows.at(-1)).toHaveTextContent('The listing source could not be reached.');
      expect(screen.queryByRole('button', { name: 'Load older polls' })).not.toBeInTheDocument();
    });

    it('asks for the polls before the oldest one loaded', async () => {
      const requested: URLSearchParams[] = [];
      serveOlderPoll(requested);
      renderTimeline();

      await userEvent.click(await screen.findByRole('button', { name: 'Load older polls' }));

      await screen.findByText('The listing source could not be reached.');
      expect(requested.map((params) => params.get('before'))).toEqual([null, OLDEST_OF_FULL_PAGE]);
    });

    it('asks for the older polls that changed while Changes only is on', async () => {
      const requested: URLSearchParams[] = [];
      serveOlderPoll(requested);
      renderTimeline();
      await userEvent.click(await screen.findByRole('button', { name: 'Changes only' }));

      await userEvent.click(await screen.findByRole('button', { name: 'Load older polls' }));

      await screen.findByText('The listing source could not be reached.');
      const [first, older] = requested.slice(-2);
      expect(first!.get('changed')).toBe('true');
      expect(first!.has('before')).toBe(false);
      expect(older!.get('changed')).toBe('true');
      expect(older!.get('before')).toBe(OLDEST_OF_FULL_PAGE);
    });

    it('offers no older polls when the first page is not full', async () => {
      serveTimeline({ polls: aFullPage().slice(1) });

      renderTimeline();

      await pollRows();
      expect(screen.queryByRole('button', { name: 'Load older polls' })).not.toBeInTheDocument();
    });

    it('disables Load older polls while the older polls load', async () => {
      serveTimeline({ polls: aFullPage() });
      testServer.use(
        http.get('/api/competitors/acme-crm/snapshots', async ({ request }) =>
          new URL(request.url).searchParams.has('before') ? new Promise<never>(() => {}) : HttpResponse.json(aFullPage()),
        ),
      );
      renderTimeline();
      const loadOlder = await screen.findByRole('button', { name: 'Load older polls' });

      await userEvent.click(loadOlder);

      expect(loadOlder).toBeDisabled();
    });

    it('keeps the loaded polls when the next page fails', async () => {
      serveTimeline({ polls: aFullPage() });
      testServer.use(
        http.get('/api/competitors/acme-crm/snapshots', ({ request }) =>
          new URL(request.url).searchParams.has('before')
            ? anInternalErrorResponse()
            : HttpResponse.json(aFullPage()),
        ),
      );
      renderTimeline();

      await userEvent.click(await screen.findByRole('button', { name: 'Load older polls' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the timeline');
      expect(await pollRows()).toHaveLength(100);
    });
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
      serveTimeline({ polls: [aFailedPoll('2026-03-05T10:16:00.000Z', 'TIMEOUT')] });
      testServer.use(
        http.get('/api/competitors/acme-crm/snapshots', anInternalErrorResponse, { once: true }),
      );
      renderTimeline();
      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the timeline');

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('Poll failed')).toBeInTheDocument();
    });

    it('asks for the polls, prices and current listing of an id that needs URI encoding', async () => {
      const requestedPaths: string[] = [];
      testServer.use(
        http.get('/api/competitors', () => HttpResponse.json([])),
        http.get('/api/competitors/:id/:resource', ({ request }) => {
          requestedPaths.push(new URL(request.url).pathname);
          return HttpResponse.json(request.url.endsWith('/current') ? NO_CURRENT_LISTING : []);
        }),
      );

      renderTimeline('acme?crm#1');

      await expect.poll(() => [...requestedPaths].sort()).toEqual([
        '/api/competitors/acme%3Fcrm%231/current',
        '/api/competitors/acme%3Fcrm%231/prices',
        '/api/competitors/acme%3Fcrm%231/snapshots',
      ]);
    });

    it('shows that the competitor is not tracked', async () => {
      testServer.use(
        http.get('/api/competitors', () => HttpResponse.json([])),
        http.get('/api/competitors/acme-cmr/prices', () => HttpResponse.json([])),
        http.get('/api/competitors/acme-cmr/snapshots', () => aNotFoundResponse()),
        http.get('/api/competitors/acme-cmr/current', () => aNotFoundResponse()),
      );

      renderTimeline('acme-cmr');

      expect(await screen.findByText('No competitor “acme-cmr”')).toBeInTheDocument();
      expect(screen.getByText(/It isn’t tracked/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to competitors' })).toHaveAttribute('href', '/');
      expect(screen.queryByRole('list', { name: 'Polls' })).not.toBeInTheDocument();
    });
  });
});
