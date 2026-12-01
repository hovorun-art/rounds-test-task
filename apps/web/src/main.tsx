import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { BrowserRouter, Route, Routes } from 'react-router';
import { errorCodeOf } from './features/competitors/competitors-api';
import { CompetitorListPage } from './features/competitors/competitor-list-page';
import { CompetitorTimelinePage } from './features/timeline/competitor-timeline-page';
import { i18n } from './i18n';
import './styles.css';

// A competitor that is not tracked will not appear by asking again.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (failures, error) => errorCodeOf(error) !== 'NOT_FOUND' && failures < 3 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<CompetitorListPage />} />
            <Route path="/competitors/:id" element={<CompetitorTimelinePage />} />
          </Routes>
        </BrowserRouter>
      </I18nextProvider>
    </QueryClientProvider>
  </StrictMode>,
);
