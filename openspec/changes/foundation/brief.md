# Brief: foundation

Kind: CRUD

## Product

Goal: one command (`docker compose up`) starts the whole system, so every later change only adds behaviour to it.

Behaviour:
- `docker compose up` starts PostgreSQL, the server, the web app, the listing source (port 4002) and the mock LLM (port 4001).
- The server applies its database migrations on start; `npm run db:migrate` does the same outside Compose.
- `GET /api/health` answers `200 {"status":"ok"}` while the server process runs.
- The web app opens to an empty page with the app name; it reaches the server under `/api` on the same origin.
- The listing source URL and the LLM (base URL, API key, model) are set by environment variables; the defaults point at the bundled listing source and mock LLM, a real OpenAI-compatible provider is only a change of these variables.
- The server refuses to start with a clear message when a variable is missing or invalid.

Not doing:
- Competitors, polling, snapshots, LLM calls, the README (later changes of the roadmap).

## Database

Database: no change. Prisma is set up with an empty schema (datasource and generator only) and no migration yet; the first model comes with `competitor-tracking`.

## Data flow

Data flow: CRUD only

## Technical

New:
- The monorepo: npm workspaces + Turborepo, `tooling/` presets (tsconfig, ESLint with layer rules, Vitest), the root scripts from `.claude/rules/tooling.md`.
- `packages/kernel` (ports, `DomainError`, `ERROR_CODES`), `packages/contracts` (Zod schemas, the health response first), `packages/service-kit` (bootstrap, Zod config, pino logging, health, error filter, helmet).
- `apps/server` (NestJS) with `/api/health` and Prisma; `apps/web` (React + Vite, TanStack Query, i18next) with one empty page.
- `compose.yaml` and Dockerfiles for the server, the web app, the listing source and the mock LLM; the provided apps are run as they are, never edited. Images: `node:26-alpine` (server, web build, listing source), `python:3.13-alpine` (mock LLM), `postgres:18-alpine`, `nginx:alpine`.
- The web app is built once and served by nginx, which also proxies `/api` to the server (one origin, no CORS).
- The server runs `prisma migrate deploy` itself before it listens, in Compose and outside it.
- `tests/system-e2e`: tests of the Compose config and the built images. The images are built once per run with `docker compose build` (BuildKit, Compose project `competitor-pulse`), and each Dockerfile installs only its own workspace.
- `tsx` (4.23.15) runs the server's TypeScript directly, with no build step; the packages are read as source. NestJS DI uses explicit `@Inject(TOKEN)`, as decorator metadata is not emitted.
Risks:
- The Compose stack and the provided apps drift apart: the system-e2e tests check that each image starts and answers its health route.
Capabilities: `service-health` (new), `system-runtime` (new)

## To confirm

