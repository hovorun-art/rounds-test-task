import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { AppShell } from './app-shell';
import { i18n } from './i18n';

describe('AppShell', () => {
  it('Web app shows its page: the app name links to the start page', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <AppShell>
            <p>Page content</p>
          </AppShell>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole('link', { name: 'CompetitorPulse' })).toHaveAttribute('href', '/');
    expect(screen.getByText('Page content')).toBeInTheDocument();
  });
});
