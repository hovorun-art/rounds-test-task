# system-runtime Specification

## Purpose
Defines how the whole CompetitorPulse system is configured and started: one Compose command, the
server's configuration from environment variables and its database migrations on start.

## Requirements

### Requirement: Compose starts the whole system
`docker compose up` SHALL start PostgreSQL, the server, the web app, the provided listing source on port 4002 and the provided mock LLM on port 4001, each from the project's own images.

#### Scenario: Compose defines every service
- **WHEN** the Compose configuration is resolved
- **THEN** it holds the services for PostgreSQL, the server, the web app, the listing source and the mock LLM, with the listing source published on 4002 and the mock LLM on 4001

#### Scenario: Listing source image answers health
- **WHEN** the listing source image is started
- **THEN** `GET /health` on it answers `200`

#### Scenario: Mock LLM image answers stats
- **WHEN** the mock LLM image is started
- **THEN** `GET /control/stats` on it answers `200`

#### Scenario: Server starts after the database is ready
- **WHEN** the Compose configuration is resolved
- **THEN** the server depends on PostgreSQL being healthy

### Requirement: Default configuration points at the bundled services
The Compose configuration SHALL point the server's listing source URL at the bundled listing source and its LLM base URL at the bundled mock LLM, and SHALL let each be overridden by an environment variable without editing a file.

#### Scenario: Defaults use the bundled services
- **WHEN** the Compose configuration is resolved without overrides
- **THEN** the server's `LISTING_SOURCE_BASE_URL` points at the listing source service and `LLM_BASE_URL` at the mock LLM service

#### Scenario: Listing source URL is overridden
- **WHEN** the Compose configuration is resolved with `LISTING_SOURCE_BASE_URL` set in the environment
- **THEN** the server's `LISTING_SOURCE_BASE_URL` is that value

#### Scenario: LLM provider is overridden
- **WHEN** the Compose configuration is resolved with `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` set in the environment
- **THEN** the server gets those three values

### Requirement: Server refuses invalid configuration
The server SHALL refuse to start, naming every missing or invalid variable, when its configuration (database URL, listing source URL, LLM base URL, API key, model, port) is missing or invalid.

#### Scenario: Missing variable
- **WHEN** the server starts without `LISTING_SOURCE_BASE_URL`
- **THEN** it exits with an error that names `LISTING_SOURCE_BASE_URL`

#### Scenario: Invalid URL
- **WHEN** the server starts with `LLM_BASE_URL` set to a value that is not a URL
- **THEN** it exits with an error that names `LLM_BASE_URL`

### Requirement: Server applies migrations before it listens
The server SHALL apply all pending database migrations before it accepts requests, and `npm run db:migrate` SHALL apply them outside Compose.

#### Scenario: Server image migrates on start
- **WHEN** the server image starts against an empty PostgreSQL
- **THEN** the migrations are applied and `GET /api/health` answers `200`

### Requirement: Web app is served with the API on one origin
The web app SHALL be served as a static build that forwards every `/api` request to the server on the same origin.

#### Scenario: Web app shows its page
- **WHEN** a browser opens the web app's root
- **THEN** the page shows the app name

#### Scenario: Web origin forwards the API
- **WHEN** a client sends `GET /api/health` to the web app's origin in the running stack
- **THEN** the response is the server's `200` with `{"status":"ok"}`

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
