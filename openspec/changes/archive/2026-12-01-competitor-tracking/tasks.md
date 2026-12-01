# Tasks

## 1. Error code and competitor contracts

Owns: packages/kernel/src/error-codes.ts, packages/service-kit/src/errors/**, packages/contracts/src/competitor.ts, packages/contracts/src/competitor.test.ts, packages/contracts/src/index.ts · Depends on: none · Done when: npm run check

- [x] 1.1 Test that `CONFLICT` maps to `409` with the uniform body (packages/service-kit/src/errors/http-error.filter.test.ts)
- [x] 1.2 `CONFLICT` in ERROR_CODES (packages/kernel/src/error-codes.ts) and its `409` in the exception filter's status table (packages/service-kit/src/errors/http-error.filter.ts)
- [x] 1.3 Test "Surrounding spaces are stripped", "Any characters but a slash are accepted" and "Invalid id is refused" (packages/contracts/src/competitor.test.ts, on AddCompetitorRequestSchema)
- [x] 1.4 CompetitorIdSchema (trimmed, non-empty, no `/`, at most 100 characters), AddCompetitorRequestSchema, CompetitorSchema `{ id, addedAt }` and CompetitorListSchema (packages/contracts/src/competitor.ts), exported from index.ts

## 2. Competitors in the server

Owns: apps/server/prisma/**, apps/server/src/** (except main.ts), apps/server/test/e2e/** · Depends on: 1 · Done when: npm run check, then npm run check:full and npm run test:e2e in the main agent

- [x] 2.1 Competitor model in apps/server/prisma/schema.prisma as in brief.md, and its migration generated with `prisma migrate dev --name competitors` (never edited by hand)
- [x] 2.2 ServerUnderTest starts a Testcontainers PostgreSQL per file, migrates it with the app's migrations, empties it before each test, and gains post/delete helpers (apps/server/test/e2e/server-under-test.ts)
- [x] 2.3 Test "Add a new id", "Add an id the source does not know", "Add an id tracked now", "Two adds of one id at once" (apps/server/test/e2e/competitors.e2e.test.ts)
- [x] 2.4 Test "List sorted by id", "Removed competitors are not listed", "Empty list" (apps/server/test/e2e/competitors.e2e.test.ts)
- [x] 2.5 Test "Remove a tracked id", "Remove an id not tracked", "Two removes of one id at once", "Remove an id with special characters", "Add a removed id again" (apps/server/test/e2e/competitors.e2e.test.ts)
- [x] 2.6 Prisma client provider for the app (apps/server/src/infra/database/), wired in apps/server/src/app/app.module.ts and closed on shutdown
- [x] 2.7 domain/competitor: CompetitorRepository (create, list tracked, re-track if removed, remove if tracked; returns the changed row or nothing), CompetitorService (add, list, remove) with Request/Response types, tokens and the ConflictError/NotFoundError they throw
- [x] 2.8 infra/competitor: PrismaCompetitorRepository (create mapping P2002 to an "exists" result; conditional `updateMany` for re-track and remove) and CompetitorServiceImpl (add: create, else re-track, else ConflictError; remove: else NotFoundError)
- [x] 2.9 app/competitor: CompetitorController (`GET`, `POST`, `DELETE /api/competitors/:id`, Zod validation of the body at the edge) and competitor.module.ts, imported in app.module.ts

## 3. Competitor list view

Owns: apps/web/src/** · Depends on: 1 · Done when: npm run check, then npm run test:e2e in the main agent

- [x] 3.1 Test "Shows tracked competitors" and "Shows the empty state" (apps/web/src/features/competitors/competitor-list-page.test.tsx, MSW)
- [x] 3.2 Test "User adds a competitor" and "User sees why an add failed" (apps/web/src/features/competitors/competitor-list-page.test.tsx)
- [x] 3.3 Test "User removes a competitor" (apps/web/src/features/competitors/competitor-list-page.test.tsx)
- [x] 3.4 features/competitors: API calls typed with the contracts (id URI-encoded in the DELETE path), TanStack Query hooks, CompetitorListPage under the app name; texts in src/locales/en.json
- [x] 3.5 main.tsx renders CompetitorListPage; features/home removed, its "Web app shows its page" test moved into competitor-list-page.test.tsx

## 4. createdAt and updatedAt on every model

Owns: apps/server/prisma/**, apps/server/src/infra/competitor/prisma-competitor-repository.int.test.ts, .claude/rules/backend.md · Depends on: 2 · Done when: npm run check, then npm run check:full and npm run test:e2e in the main agent

- [x] 4.1 Rule in .claude/rules/backend.md: every model has `createdAt DateTime @default(now()) @map("created_at")` and `updatedAt DateTime @updatedAt @map("updated_at")`
- [x] 4.2 Test that adding a removed id again keeps `createdAt` and moves `updatedAt` (apps/server/src/infra/competitor/prisma-competitor-repository.int.test.ts, Testcontainers PostgreSQL)
- [x] 4.3 `createdAt` and `updatedAt` on Competitor in schema.prisma; the competitors migration generated again with `prisma migrate dev` (the old folder removed, never edited by hand)

## 5. Soft delete through Prisma, plain repositories, no addedAt

Owns: .claude/rules/backend.md, apps/server/prisma/**, apps/server/src/** (except main.ts), apps/server/test/e2e/**, packages/contracts/src/competitor.ts, packages/contracts/src/competitor.test.ts, apps/web/src/features/competitors/** · Depends on: 4 · Done when: npm run check, then npm run check:full and npm run test:e2e in the main agent

- [x] 5.1 Rules in .claude/rules/backend.md: every model has `deletedAt DateTime? @map("deleted_at")` after createdAt/updatedAt; soft delete is the only delete, through the shared Prisma extension; repositories are plain create, update, remove, list, a state condition being a simple filter
- [x] 5.2 Test that the soft-delete extension hides deleted rows from reads, adds "not deleted" to writes unless the filter names deletedAt, and turns delete into setting deletedAt (apps/server/src/infra/database/soft-delete-extension.int.test.ts)
- [x] 5.3 The soft-delete Prisma client extension (apps/server/src/infra/database/soft-delete-extension.ts), applied to the client in app/database/database.module.ts
- [x] 5.4 Competitor model: drop addedAt, rename removedAt to deletedAt; the competitors migration generated again by Prisma
- [x] 5.5 CompetitorRepository as create, update (with a deleted filter), remove, list; PrismaCompetitorRepository and CompetitorServiceImpl moved onto them; the int test moved to the new methods
- [x] 5.6 CompetitorSchema `{ id, createdAt }`: contract, its test, the e2e tests ("Add an id tracked now", "Add a removed id again" on createdAt) and the web test data

## 6. Ids that cannot be stored or removed are refused

Owns: packages/contracts/src/competitor.ts, packages/contracts/src/competitor.test.ts, apps/web/src/locales/en.json · Depends on: 5 · Done when: npm run check

- [x] 6.1 CompetitorIdSchema refuses `.`, `..`, control characters (`\u0000`-`\u001F`, `\u007F`) and lone surrogates, with rows in the "Invalid id is refused" contract test; the web's VALIDATION_FAILED text names the new rule
