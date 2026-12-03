import type { SummaryStatus } from '@competitor-pulse/contracts';
import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { SummaryLine, type SummaryLineProps } from './summary-line';

function renderLine(props: Partial<SummaryLineProps> & { summaryStatus: SummaryStatus }): void {
  render(
    <I18nextProvider i18n={i18n}>
      <SummaryLine summary={null} summarySource={null} {...props} />
    </I18nextProvider>,
  );
}

describe('SummaryLine', () => {
  it('An LLM summary line', () => {
    renderLine({ summary: 'Acme now pitches AI-drafted emails.', summarySource: 'LLM', summaryStatus: 'DONE' });

    expect(screen.getByText('Acme now pitches AI-drafted emails.')).toBeInTheDocument();
    expect(screen.getByText('AI')).toBeInTheDocument();
  });

  it('A code summary line', () => {
    renderLine({
      summary: 'Price changed from $49/mo to $59/mo. Tagline removed.',
      summarySource: 'CODE',
      summaryStatus: 'DONE',
    });

    expect(screen.getByText('Price changed from $49/mo to $59/mo. Tagline removed.')).toBeInTheDocument();
    expect(screen.queryByText('AI')).not.toBeInTheDocument();
  });

  it('A pending summary line', () => {
    renderLine({ summaryStatus: 'PENDING' });

    expect(screen.getByText('Summary pending')).toBeInTheDocument();
  });

  it.each([
    ['UNAVAILABLE', 'LLM unavailable'],
    ['UNUSABLE', 'LLM answer unusable'],
    ['CAP_REACHED', 'Daily LLM limit reached'],
  ] as const)('Why there is no summary: %s', (summaryStatus, reason) => {
    renderLine({ summaryStatus });

    expect(screen.getByText(reason)).toBeInTheDocument();
  });
});
