import { PrismaPg } from '@prisma/adapter-pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaCliMigrator } from '../database/prisma-cli-migrator.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaCompetitorRepository } from './prisma-competitor-repository.js';

describe('PrismaCompetitorRepository', () => {
  let database: StartedPostgreSqlContainer;
  let raw: PrismaClient;
  let repository: PrismaCompetitorRepository;

  beforeAll(async () => {
    database = await new PostgreSqlContainer('postgres:18-alpine').start();
    await new PrismaCliMigrator({ databaseUrl: database.getConnectionUri() }).migrate();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.getConnectionUri() }) });
    repository = new PrismaCompetitorRepository({ prisma: raw.$extends(softDelete) as unknown as PrismaClient });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(() => raw.competitor.deleteMany());

  it('answers null when the id exists', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.create({ id: 'acme-crm' })).toBeNull();
  });

  it('answers null when the id exists as a deleted row', async () => {
    await repository.create({ id: 'acme-crm' });
    await repository.remove({ id: 'acme-crm' });

    expect(await repository.create({ id: 'acme-crm' })).toBeNull();
  });

  it('soft deletes a row on remove', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.remove({ id: 'acme-crm' })).toBe(true);
    expect((await raw.competitor.findUniqueOrThrow({ where: { id: 'acme-crm' } })).deletedAt).toBeInstanceOf(Date);
  });

  it('answers false when removing an unknown id', async () => {
    expect(await repository.remove({ id: 'acme-crm' })).toBe(false);
  });

  it('keeps createdAt and moves updatedAt when a deleted row is brought back', async () => {
    await repository.create({ id: 'acme-crm' });
    await repository.remove({ id: 'acme-crm' });
    const before = await raw.competitor.findUniqueOrThrow({ where: { id: 'acme-crm' } });

    await repository.update({ id: 'acme-crm', deleted: true, data: { deletedAt: null } });

    const after = await raw.competitor.findUniqueOrThrow({ where: { id: 'acme-crm' } });
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.deletedAt).toBeNull();
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });

  it('does not bring back a row that is not deleted', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.update({ id: 'acme-crm', deleted: true, data: { deletedAt: null } })).toBeNull();
  });

  it('answers false when removing a row that is already deleted', async () => {
    await repository.create({ id: 'acme-crm' });
    await repository.remove({ id: 'acme-crm' });

    expect(await repository.remove({ id: 'acme-crm' })).toBe(false);
  });
});
