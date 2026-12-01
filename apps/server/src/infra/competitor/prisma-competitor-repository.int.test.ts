import { PrismaPg } from '@prisma/adapter-pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaCliMigrator } from '../database/prisma-cli-migrator.js';
import { PrismaCompetitorRepository } from './prisma-competitor-repository.js';

describe('PrismaCompetitorRepository', () => {
  let database: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let repository: PrismaCompetitorRepository;

  beforeAll(async () => {
    database = await new PostgreSqlContainer('postgres:18-alpine').start();
    await new PrismaCliMigrator({ databaseUrl: database.getConnectionUri() }).migrate();
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.getConnectionUri() }) });
    repository = new PrismaCompetitorRepository({ prisma });
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await database.stop();
  });

  it('keeps createdAt and moves updatedAt when a removed id is added again', async () => {
    await repository.create({ id: 'acme-crm', addedAt: new Date('2026-12-01T10:00:00.000Z') });
    await repository.remove({ id: 'acme-crm', removedAt: new Date('2026-12-01T11:00:00.000Z') });
    const before = await prisma.competitor.findUniqueOrThrow({ where: { id: 'acme-crm' } });

    await repository.trackAgain({ id: 'acme-crm', addedAt: new Date('2026-12-02T09:00:00.000Z') });

    const after = await prisma.competitor.findUniqueOrThrow({ where: { id: 'acme-crm' } });
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });
});
