import type { BannerList, CurrentListing, FailureReason } from '@competitor-pulse/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { testServer } from '../../test-server';
import { CurrentListingCard } from './current-listing-card';

const NOW = '2026-03-06T12:00:00.000Z';
const LONG_DESCRIPTION = 'Acme CRM scores every lead and drafts follow-up emails for you. Track deals and log calls.';

/** A listed competitor whose last poll was OK; every field got its value on Feb 10 unless overridden. */
function aCurrentListing(overrides: Partial<CurrentListing> = {}): CurrentListing {
  return {
    listing: {
      title: 'Acme CRM',
      tagline: 'Sell faster',
      description: LONG_DESCRIPTION,
      price: { text: '$59/mo', amount: 59, currency: 'USD', period: 'MONTH' },
    },
    listedAt: '2026-03-06T11:46:00.000Z',
    since: {
      title: '2026-02-10T08:00:00.000Z',
      tagline: '2026-02-10T08:00:00.000Z',
      description: '2026-02-10T08:00:00.000Z',
      price: '2026-02-10T08:00:00.000Z',
    },
    lastPoll: { fetchedAt: '2026-03-06T11:46:00.000Z', outcome: 'LISTED', failure: null },
    notListed: null,
    ...overrides,
  };
}

/** Resolves when a response for `path` has been served. */
function whenServed(path: string): Promise<void> {
  return new Promise((served) => {
    testServer.events.on('response:mocked', function onResponse({ request }) {
      if (!request.url.endsWith(path)) return;
      testServer.events.removeListener('response:mocked', onResponse);
      served();
    });
  });
}

/** Serves the current listing of `acme-crm`; the returned promise resolves when the response has been served. */
function serveCurrentListing(current: CurrentListing | 'error'): Promise<void> {
  testServer.use(
    http.get('/api/competitors/acme-crm/current', () =>
      current === 'error'
        ? HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 })
        : HttpResponse.json(current),
    ),
  );
  return whenServed('/api/competitors/acme-crm/current');
}

/** Serves the banners of `acme-crm` seen in the last 24 hours; the returned promise resolves when they have been served. */
function serveBanners(banners: BannerList | 'error'): Promise<void> {
  testServer.use(
    http.get('/api/competitors/acme-crm/banners', () =>
      banners === 'error'
        ? HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 })
        : HttpResponse.json(banners),
    ),
  );
  return whenServed('/api/competitors/acme-crm/banners');
}

const NO_LISTING = aCurrentListing({
  listing: null,
  listedAt: null,
  since: { title: null, tagline: null, description: null, price: null },
  lastPoll: null,
});

function renderCard(): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <CurrentListingCard id="acme-crm" />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

describe('CurrentListingCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('Current listing card', async () => {
    void serveCurrentListing(
      aCurrentListing({
        since: {
          title: '2026-02-10T08:00:00.000Z',
          tagline: '2026-03-06T03:16:00.000Z',
          description: '2026-02-10T08:00:00.000Z',
          price: '2026-02-27T09:00:00.000Z',
        },
      }),
    );

    renderCard();

    expect(await screen.findByRole('heading', { name: 'Current listing' })).toBeInTheDocument();
    expect(screen.getByText('Live · as of Today, 11:46')).toBeInTheDocument();
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
    expect(screen.getByText('Sell faster')).toBeInTheDocument();
    expect(screen.getByText('Changed Today, 03:16')).toBeInTheDocument();
    expect(screen.getByText('$59/mo')).toBeInTheDocument();
    expect(screen.getByText('59 · USD · month')).toBeInTheDocument();
    expect(screen.getByText('since Feb 27')).toBeInTheDocument();
  });

  it('Description shortened with a toggle to show it in full', async () => {
    void serveCurrentListing(aCurrentListing());
    renderCard();
    const description = await screen.findByText(LONG_DESCRIPTION);
    expect(description).toHaveClass('clamped');

    await userEvent.click(screen.getByRole('button', { name: 'Show full description' }));

    expect(description).not.toHaveClass('clamped');
    expect(screen.getByRole('button', { name: 'Hide full description' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('Current listing when not listed', async () => {
    void serveCurrentListing(
      aCurrentListing({
        listedAt: '2026-03-06T08:16:00.000Z',
        lastPoll: { fetchedAt: '2026-03-06T11:16:00.000Z', outcome: 'NOT_LISTED', failure: null },
        notListed: { since: '2026-03-06T09:16:00.000Z', polls: 3 },
      }),
    );

    renderCard();

    expect(await screen.findByText('Listing not found (404) since Today, 09:16.')).toBeInTheDocument();
    expect(screen.getByText(/3 polls in a row/)).toBeInTheDocument();
    expect(screen.queryByText(/Live/)).not.toBeInTheDocument();
    expect(screen.getByText('Last successful snapshot · Today, 08:16')).toBeInTheDocument();
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
  });

  it('Not listed for a single poll reads in the singular', async () => {
    void serveCurrentListing(
      aCurrentListing({
        lastPoll: { fetchedAt: '2026-03-06T11:16:00.000Z', outcome: 'NOT_LISTED', failure: null },
        notListed: { since: '2026-03-06T11:16:00.000Z', polls: 1 },
      }),
    );

    renderCard();

    expect(await screen.findByText(/1 poll in a row/)).toBeInTheDocument();
  });

  it('Current listing when the last poll failed', async () => {
    const failure: FailureReason = 'RATE_LIMITED';
    void serveCurrentListing(
      aCurrentListing({
        listedAt: '2026-03-06T09:16:00.000Z',
        lastPoll: { fetchedAt: '2026-03-06T10:16:00.000Z', outcome: 'FAILED', failure },
      }),
    );

    renderCard();

    expect(await screen.findByText('Last poll failed · Today, 10:16.')).toBeInTheDocument();
    expect(screen.getByText('Rate limited by the listing source (HTTP 429).')).toBeInTheDocument();
    expect(screen.getByText('Last successful snapshot · Today, 09:16')).toBeInTheDocument();
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
  });

  it('Fields without a value say they are not set', async () => {
    void serveCurrentListing(
      aCurrentListing({
        listing: {
          title: null,
          tagline: null,
          description: LONG_DESCRIPTION,
          price: { text: null, amount: null, currency: null, period: null },
        },
      }),
    );

    renderCard();

    expect(await screen.findByRole('heading', { name: 'Current listing' })).toBeInTheDocument();
    expect(screen.getAllByText('Not set')).toHaveLength(3);
    expect(screen.queryByText(/USD|month/)).not.toBeInTheDocument();
  });

  it('Description toggle and its since label share one row below the text', async () => {
    void serveCurrentListing(aCurrentListing());
    renderCard();
    const toggle = await screen.findByRole('button', { name: 'Show full description' });

    const row = toggle.parentElement as HTMLElement;
    expect(row).toHaveClass('clamp-row');
    expect(within(row).getByText('since Feb 10')).toBeInTheDocument();
    expect(screen.getByText(LONG_DESCRIPTION).compareDocumentPosition(row)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('The title has no since label', async () => {
    void serveCurrentListing(aCurrentListing({ listing: { ...aCurrentListing().listing!, description: null } }));
    renderCard();
    const title = await screen.findByText('Acme CRM');

    expect(within(title.parentElement as HTMLElement).queryByText(/since|Changed/)).not.toBeInTheDocument();
  });

  it('No listing yet hides the card', async () => {
    const served = serveCurrentListing(NO_LISTING);

    renderCard();
    await served;
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Current listing' })).not.toBeInTheDocument());

    expect(screen.queryByRole('heading', { name: 'Current listing' })).not.toBeInTheDocument();
  });

  it('A current listing that cannot be loaded hides the card', async () => {
    const served = serveCurrentListing('error');

    renderCard();
    await served;
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Current listing' })).not.toBeInTheDocument());

    expect(screen.queryByRole('heading', { name: 'Current listing' })).not.toBeInTheDocument();
  });

  it('Promo banners of the last 24 hours', async () => {
    void serveCurrentListing(aCurrentListing());
    void serveBanners([
      { text: 'Webinar Thursday', lastSeenAt: '2026-03-06T11:46:00.000Z' },
      { text: 'Spring sale', lastSeenAt: '2026-03-05T18:16:00.000Z' },
    ]);

    renderCard();

    const [newest, older] = within(await screen.findByRole('list', { name: 'Promo banners' })).getAllByRole('listitem');
    expect(within(newest!).getByText('Webinar Thursday')).toBeInTheDocument();
    expect(within(newest!).getByText('last seen Today, 11:46')).toBeInTheDocument();
    expect(within(older!).getByText('Spring sale')).toBeInTheDocument();
    expect(within(older!).getByText('last seen Mar 5, 18:16')).toBeInTheDocument();
    expect(screen.getByText('last 24 h')).toBeInTheDocument();
    expect(screen.getByText('Banners change often, so they aren’t counted as changes.')).toBeInTheDocument();
  });

  it('No promo banners', async () => {
    void serveCurrentListing(aCurrentListing());
    void serveBanners([]);

    renderCard();

    expect(await screen.findByText('None')).toBeInTheDocument();
    expect(screen.getByText('Promo banners')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Promo banners' })).not.toBeInTheDocument();
  });

  it('Banners that cannot be loaded leave the row out', async () => {
    void serveCurrentListing(aCurrentListing());
    const bannersServed = serveBanners('error');

    renderCard();
    await bannersServed;

    expect(await screen.findByText('Sell faster')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Promo banners')).not.toBeInTheDocument());
  });
});
