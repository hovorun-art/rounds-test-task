import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { CompetitorListPage } from './features/competitors/competitor-list-page';
import { i18n } from './i18n';
import './styles.css';

const queryClient = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <CompetitorListPage />
      </I18nextProvider>
    </QueryClientProvider>
  </StrictMode>,
);
