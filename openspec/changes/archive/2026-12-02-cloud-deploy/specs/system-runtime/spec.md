# Spec Delta

## ADDED Requirements

### Requirement: Database password comes from the environment
The Compose configuration SHALL take the PostgreSQL password from `POSTGRES_PASSWORD` for both the database and the server's database URL, and SHALL keep the current local password when it is unset.

#### Scenario: Database password is overridden
- **WHEN** the Compose configuration is resolved with `POSTGRES_PASSWORD` set in the environment
- **THEN** PostgreSQL gets that password and the server's `DATABASE_URL` holds it

#### Scenario: Local password stays the default
- **WHEN** the Compose configuration is resolved without `POSTGRES_PASSWORD`
- **THEN** PostgreSQL and the server's `DATABASE_URL` use the password `competitor_pulse`

### Requirement: Web app sends security headers
The web app's static responses SHALL carry a Content Security Policy that allows only its own origin, HSTS, `X-Content-Type-Options: nosniff`, a `Referrer-Policy`, a `Permissions-Policy`, a ban on framing, and no web server version; `/api` responses SHALL carry the server's own headers without duplicates added by the web server.

#### Scenario: Page carries the security headers
- **WHEN** a client requests the web app's root
- **THEN** the response has `Content-Security-Policy` with `default-src 'self'` and `frame-ancestors 'none'`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` and `X-Frame-Options: DENY`

#### Scenario: Web server version is hidden
- **WHEN** a client requests the web app's root
- **THEN** the `Server` header holds no version number

#### Scenario: API headers are not duplicated
- **WHEN** a client sends `GET /api/health` to the web app's origin
- **THEN** the response has no `Content-Security-Policy` or `X-Frame-Options` added by the web server

#### Scenario: Page renders under its policy
- **WHEN** a browser opens the web app on the local Compose stack
- **THEN** the page shows the app name and the console reports no Content Security Policy violation

### Requirement: Web app sends cache headers
The web app SHALL mark its hashed build assets as immutable for a long time and SHALL make clients revalidate `index.html` on every load.

#### Scenario: Hashed assets are cached
- **WHEN** a client requests a file under `/assets/`
- **THEN** the response has `Cache-Control` with `immutable` and a `max-age` of a year

#### Scenario: Page is revalidated
- **WHEN** a client requests the web app's root or a client-side route
- **THEN** the response has `Cache-Control: no-cache`
