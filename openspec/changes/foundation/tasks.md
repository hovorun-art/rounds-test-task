# Tasks

## 1. Monorepo, tooling, kernel and contracts

Owns: package.json, package-lock.json, turbo.json, tsconfig.json, eslint.config.js, .nvmrc, .dockerignore, tooling/**, packages/kernel/**, packages/contracts/**, packages/service-kit/package.json, apps/server/package.json, apps/web/package.json, tests/support/package.json, tests/system-e2e/package.json · Depends on: none · Done when: npm run check

- [x] 1.1 Root package.json (npm workspaces apps/*, packages/*, tests/*; packageManager; scripts check, check:full, test:e2e, db:migrate) and turbo.json with the tasks from .claude/rules/tooling.md
- [x] 1.2 tooling/: shared tsconfig presets, ESLint config with eslint-plugin-boundaries layer rules, tooling/vitest.js with workspaceTest
- [x] 1.3 The package.json of every workspace of this change with all its dependencies (service-kit, server, web, tests/support, tests/system-e2e), installed once into package-lock.json
- [x] 1.4 packages/kernel: Clock, Random, Sleeper ports, DomainError and ERROR_CODES (NOT_FOUND, VALIDATION_FAILED, INTERNAL)
- [x] 1.5 packages/contracts: HealthResponse and ErrorBody Zod schemas (ErrorCode built from ERROR_CODES)

## 2. Service-kit and the server with health and Prisma

Owns: packages/service-kit/** (except package.json), apps/server/** (except package.json) · Depends on: 1 · Done when: npm run check

- [x] 2.1 Test "Missing variable" and "Invalid URL" (packages/service-kit/src/config/zod-config-loader.test.ts)
- [x] 2.2 service-kit: config loader from environment variables through an app's Zod schema, naming every invalid variable
- [x] 2.3 service-kit: bootstrap (helmet, /api prefix, pino logger port PinoLogger, exception filter mapping ERROR_CODES to HTTP status and the uniform body), health module
- [x] 2.4 Test "Health answers ok", "Health does not depend on the listing source", "Unknown route", "Health response has security headers" (apps/server/test/e2e/health.e2e.test.ts, apps/server/test/e2e/server-under-test.ts)
- [x] 2.5 apps/server: config schema (DATABASE_URL, LISTING_SOURCE_BASE_URL, LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, PORT), app.module.ts, main.ts using the service-kit bootstrap
- [x] 2.6 apps/server/prisma/schema.prisma (datasource and generator only) and the start script that runs prisma migrate deploy before main.ts listens; root db:migrate runs the same migrate

## 3. Empty web app

Owns: apps/web/** (except package.json) · Depends on: 1 · Done when: npm run check

- [x] 3.1 Test "Web app shows its page" (apps/web/src/features/home/home-page.test.tsx)
- [x] 3.2 apps/web: Vite config with /api proxy for dev, main.tsx with TanStack Query and i18next providers, locales/en.json with the app name, src/features/home/home-page.tsx, src/test-server.ts (MSW), src/styles.css

## 4. Compose stack and images

Owns: compose.yaml, apps/server/Dockerfile, apps/web/Dockerfile, apps/web/nginx.conf, docker/**, tests/support/** (except package.json), tests/system-e2e/** (except package.json) · Depends on: 2, 3 · Done when: npm run check:full

- [x] 4.1 Test "Compose defines every service", "Server starts after the database is ready", "Defaults use the bundled services", "Listing source URL is overridden", "LLM provider is overridden" (tests/system-e2e/compose-config.int.test.ts, resolving with docker compose config)
- [x] 4.2 compose.yaml: postgres (healthcheck), server (depends on postgres healthy, env defaults with ${VAR:-default} overrides), web, listing-source on 4002, mock-llm on 4001
- [x] 4.3 Test "Listing source image answers health" and "Mock LLM image answers stats" (tests/system-e2e/provided-images.int.test.ts)
- [x] 4.4 docker/listing-source.Dockerfile (node:26-alpine) and docker/mock-llm.Dockerfile (python:3.13-alpine) that copy the provided apps unchanged
- [x] 4.5 Test "Server image migrates on start" (tests/system-e2e/server-image.int.test.ts, against a Testcontainers PostgreSQL)
- [x] 4.6 apps/server/Dockerfile (node:26-alpine, multi-stage build of the workspace)
- [x] 4.7 Test "Web origin forwards the API" (tests/system-e2e/web-image.int.test.ts)
- [x] 4.8 apps/web/Dockerfile (node:26-alpine build, nginx:alpine serve) and apps/web/nginx.conf proxying /api to the server
