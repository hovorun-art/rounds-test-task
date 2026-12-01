import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <>
      <header className="app-header">
        <div className="app-header-inner">
          <span className="app-logo" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12h4l3-7 4 14 3-7h4" />
            </svg>
          </span>
          <h1 className="app-name">
            <Link to="/">{t('app.name')}</Link>
          </h1>
        </div>
      </header>
      <main className="page">{children}</main>
    </>
  );
}
