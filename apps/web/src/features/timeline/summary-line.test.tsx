import type { Listing, SummaryStatus } from '@competitor-pulse/contracts';
import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { SummaryLine, type SummaryLineProps } from './summary-line';

function aListing(price: Partial<Listing['price']> = {}, title = 'Acme CRM'): Listing {
  return {
    title,
    tagline: null,
    description: null,
    price: { text: null, amount: null, currency: null, period: null, ...price },
  };
}

function renderLine(props: Partial<SummaryLineProps> & { summaryStatus: SummaryStatus }): void {
  render(
    <I18nextProvider i18n={i18n}>
      <SummaryLine summary={null} changes={null} listing={null} previous={null} {...props} />
    </I18nextProvider>,
  );
}

describe('SummaryLine', () => {
  it('shows an LLM summary with the AI mark', () => {
    renderLine({ summary: 'Acme now pitches AI-drafted emails.', summaryStatus: 'DONE' });

    expect(screen.getByText('Acme now pitches AI-drafted emails.')).toBeInTheDocument();
    expect(screen.getByText('AI')).toBeInTheDocument();
  });

  it('writes a price change from both read prices', () => {
    renderLine({
      changes: ['PRICE_CHANGED'],
      summaryStatus: 'DONE',
      listing: aListing({ text: '$59/mo', amount: 59, currency: 'USD', period: 'MONTH' }),
      previous: { outcome: 'LISTED', listing: aListing({ text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' }) },
    });

    expect(screen.getByText('Price changed from $49 / month to $59 / month')).toBeInTheDocument();
    expect(screen.queryByText('AI')).not.toBeInTheDocument();
  });

  it('writes a price change from the texts when a side was not read', () => {
    renderLine({
      changes: ['PRICE_CHANGED'],
      summaryStatus: 'DONE',
      listing: aListing({ text: 'Contact us' }),
      previous: { outcome: 'LISTED', listing: aListing({ text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' }) },
    });

    expect(screen.getByText('Price changed from $49/mo to Contact us')).toBeInTheDocument();
  });

  it('writes an absent price side as Not set when the price was read without its text', () => {
    renderLine({
      changes: ['PRICE_CHANGED'],
      summaryStatus: 'DONE',
      listing: aListing({ text: '$59/mo' }),
      previous: { outcome: 'LISTED', listing: aListing() },
    });

    expect(screen.getByText('Price changed from Not set to $59/mo')).toBeInTheDocument();
  });

  it('writes a price change without a period or currency from the amount alone', () => {
    renderLine({
      changes: ['PRICE_CHANGED'],
      summaryStatus: 'DONE',
      listing: aListing({ text: '59', amount: 59 }),
      previous: { outcome: 'LISTED', listing: aListing({ text: '49', amount: 49 }) },
    });

    expect(screen.getByText('Price changed from 49 to 59')).toBeInTheDocument();
  });

  it.each([
    ['PRICE_CHANGED', 'Price changed'],
    ['RENAMED', 'Renamed'],
  ] as const)('writes the short %s line when there is no listing to compare', (kind, line) => {
    renderLine({ changes: [kind], summaryStatus: 'DONE', listing: null, previous: { outcome: 'NOT_LISTED', listing: null } });

    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it.each([
    ['DELISTED', 'No longer listed (404)'],
    ['BACK', 'Listed again'],
    ['NOW_LISTED', 'Now listed'],
    ['DESCRIPTION_REVERTED', 'Description went back to an earlier text'],
    ['TAGLINE_REMOVED', 'Tagline removed'],
    ['DESCRIPTION_REMOVED', 'Description removed'],
  ] as const)('writes the %s line', (kind, line) => {
    renderLine({ changes: [kind], summaryStatus: 'DONE' });

    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it('writes a rename and one line for each other changed field', () => {
    renderLine({
      changes: ['RENAMED', 'TAGLINE_REVERTED'],
      summaryStatus: 'DONE',
      listing: aListing({}, 'Acme CRM 2.0'),
      previous: { outcome: 'LISTED', listing: aListing({}, 'Acme CRM') },
    });

    expect(screen.getByText('Renamed from Acme CRM to Acme CRM 2.0')).toBeInTheDocument();
    expect(screen.getByText('Tagline went back to an earlier text')).toBeInTheDocument();
  });

  it('says a summary is pending', () => {
    renderLine({ summaryStatus: 'PENDING' });

    expect(screen.getByText('Summary pending')).toBeInTheDocument();
  });

  it.each([
    ['UNAVAILABLE', 'LLM unavailable'],
    ['UNUSABLE', 'LLM answer unusable'],
    ['CAP_REACHED', 'Daily LLM limit reached'],
  ] as const)('says why there is no summary when %s', (summaryStatus, reason) => {
    renderLine({ summaryStatus });

    expect(screen.getByText(reason)).toBeInTheDocument();
  });
});
