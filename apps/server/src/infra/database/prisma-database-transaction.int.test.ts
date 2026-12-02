import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaDatabaseTransaction } from './prisma-database-transaction.js';
import { softDelete } from './soft-delete-extension.js';

describe('PrismaDatabaseTransaction', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let transaction: PrismaDatabaseTransaction;
  let routed: PrismaClient;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    transaction = new PrismaDatabaseTransaction({ prisma: raw.$extends(softDelete) as unknown as PrismaClient });
    routed = transaction.routedClient();
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
  });

  it('keeps every write when the run succeeds', async () => {
    await transaction.run({
      work: async () => {
        await routed.competitor.create({ data: { id: 'acme-crm' } });
        await routed.competitor.create({ data: { id: 'orbit-hr' } });
      },
    });

    const competitors = await raw.competitor.findMany({ orderBy: { id: 'asc' } });
    expect(competitors.map((competitor) => competitor.id)).toEqual(['acme-crm', 'orbit-hr']);
  });

  it('keeps no write when the run throws', async () => {
    const failing = transaction.run({
      work: async () => {
        await routed.competitor.create({ data: { id: 'acme-crm' } });
        throw new Error('the second write failed');
      },
    });

    await expect(failing).rejects.toThrow('the second write failed');
    expect(await raw.competitor.count()).toBe(0);
  });

  it('answers what the work returns', async () => {
    const answer = await transaction.run({ work: () => Promise.resolve('done') });

    expect(answer).toBe('done');
  });

  it('rolls back only the run that throws when two runs overlap', async () => {
    let commitDone: () => void = () => undefined;
    const committed = new Promise<void>((resolve) => {
      commitDone = resolve;
    });
    const failing = transaction.run({
      work: async () => {
        await routed.competitor.create({ data: { id: 'acme-crm' } });
        await committed;
        throw new Error('the first run failed');
      },
    });
    const committing = transaction.run({
      work: async () => {
        await routed.competitor.create({ data: { id: 'orbit-hr' } });
      },
    }).then(commitDone);

    await expect(failing).rejects.toThrow('the first run failed');
    await committing;
    const competitors = await raw.competitor.findMany();
    expect(competitors.map((competitor) => competitor.id)).toEqual(['orbit-hr']);
  });

  it('still soft deletes a row from inside a run', async () => {
    await routed.competitor.create({ data: { id: 'acme-crm' } });

    await transaction.run({ work: () => routed.competitor.delete({ where: { id: 'acme-crm' } }) });

    expect(await routed.competitor.count()).toBe(0);
    expect(await raw.competitor.count({ where: { deletedAt: { not: null } } })).toBe(1);
  });

  it('writes outside a run at once', async () => {
    await routed.competitor.create({ data: { id: 'acme-crm' } });

    expect(await raw.competitor.count()).toBe(1);
  });
});
