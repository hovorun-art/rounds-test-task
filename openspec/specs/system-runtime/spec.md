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
