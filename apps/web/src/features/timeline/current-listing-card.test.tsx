import type { CurrentListing, FailureReason } from '@competitor-pulse/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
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

/** Serves the current listing of `acme-crm`; the returned promise resolves when the card has asked for it. */
function serveCurrentListing(current: CurrentListing | 'error'): Promise<void> {
  return new Promise((asked) => {
    testServer.use(
      http.get('/api/competitors/acme-crm/current', () => {
        asked();
        return current === 'error'
          ? HttpResponse.json({ code: 'INTERNAL', message: 'Down', details: {} }, { status: 500 })
          : HttpResponse.json(current);
      }),
    );
  });
}

function renderCard(): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <CurrentListingCard id="acme-crm" />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

/** Lets the card react to an answer that shows nothing. */
const settle = () => new Promise((done) => setTimeout(done, 50));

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
    expect(screen.getByText('Live · as of Mar 6, 11:46')).toBeInTheDocument();
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
    expect(screen.getByText('Sell faster')).toBeInTheDocument();
    expect(screen.getByText('Changed Mar 6, 03:16')).toBeInTheDocument();
    expect(screen.getByText('$59/mo')).toBeInTheDocument();
    expect(screen.getByText('59 · USD · month')).toBeInTheDocument();
    expect(screen.getByText('since Feb 27')).toBeInTheDocument();
  });

  it('Description shortened with a toggle to show it in full', async () => {
    void serveCurrentListing(aCurrentListing());
    renderCard();
    const description = await screen.findByText(LONG_DESCRIPTION);
    expect(description).toHaveClass('now-clamped');

    await userEvent.click(screen.getByRole('button', { name: 'Show full description' }));

    expect(description).not.toHaveClass('now-clamped');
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

    expect(await screen.findByText('Listing not found (404) since Mar 6, 09:16.')).toBeInTheDocument();
    expect(screen.getByText(/3 polls in a row/)).toBeInTheDocument();
    expect(screen.getByText('Last successful snapshot · Mar 6, 08:16')).toBeInTheDocument();
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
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

    expect(await screen.findByText('Last poll failed · Mar 6, 10:16.')).toBeInTheDocument();
    expect(screen.getByText('Rate limited by the listing source (HTTP 429).')).toBeInTheDocument();
    expect(screen.getByText('Last successful snapshot · Mar 6, 09:16')).toBeInTheDocument();
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
  });

  it('No listing yet hides the card', async () => {
    const asked = serveCurrentListing(
      aCurrentListing({
        listing: null,
        listedAt: null,
        since: { title: null, tagline: null, description: null, price: null },
        lastPoll: null,
      }),
    );

    renderCard();
    await asked;
    await settle();

    expect(screen.queryByRole('heading', { name: 'Current listing' })).not.toBeInTheDocument();
  });

  it('A current listing that cannot be loaded hides the card', async () => {
    const asked = serveCurrentListing('error');

    renderCard();
    await asked;
    await settle();

    expect(screen.queryByRole('heading', { name: 'Current listing' })).not.toBeInTheDocument();
  });
});
