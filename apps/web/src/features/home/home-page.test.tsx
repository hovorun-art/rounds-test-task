import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { HomePage } from './home-page';

describe('HomePage', () => {
  it('Web app shows its page', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <HomePage />
      </I18nextProvider>,
    );

    expect(screen.getByRole('heading', { name: 'CompetitorPulse' })).toBeInTheDocument();
  });
});
