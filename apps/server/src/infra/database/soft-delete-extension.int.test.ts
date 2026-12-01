import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from './soft-delete-extension.js';

describe('softDelete', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let prisma: ReturnType<PrismaClient['$extends']> & PrismaClient;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    prisma = raw.$extends(softDelete) as typeof prisma;
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await raw.competitor.deleteMany();
    await raw.competitor.createMany({ data: [{ id: 'acme-crm' }, { id: 'ferry-pay' }] });
  });

  it('turns a delete into setting deletedAt and keeps the row', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    const row = await raw.competitor.findUniqueOrThrow({ where: { id: 'ferry-pay' } });
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  it('hides deleted rows from reads', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    const rows = await prisma.competitor.findMany({ orderBy: { id: 'asc' } });

    expect(rows.map((row) => row.id)).toEqual(['acme-crm']);
  });

  it('does not write to a deleted row', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    const { count } = await prisma.competitor.updateMany({ where: { id: 'ferry-pay' }, data: { deletedAt: null } });

    expect(count).toBe(0);
  });

  it('does not delete a deleted row again', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    await expect(prisma.competitor.delete({ where: { id: 'ferry-pay' } })).rejects.toMatchObject({ code: 'P2025' });
  });

  it('does not update a deleted row by its id', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    await expect(
      prisma.competitor.update({ where: { id: 'ferry-pay' }, data: { deletedAt: null } }),
    ).rejects.toMatchObject({ code: 'P2025' });
  });

  it('hides a deleted row from findUnique', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    expect(await prisma.competitor.findUnique({ where: { id: 'ferry-pay' } })).toBeNull();
  });

  it('leaves a deleted row out of count', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    expect(await prisma.competitor.count()).toBe(1);
  });

  it('does not let an upsert rewrite a deleted row', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    await expect(
      prisma.competitor.upsert({ where: { id: 'ferry-pay' }, create: { id: 'ferry-pay' }, update: { deletedAt: null } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('turns a deleteMany into setting deletedAt on every row', async () => {
    const { count } = await prisma.competitor.deleteMany();

    expect(count).toBe(2);
    expect(await raw.competitor.count({ where: { deletedAt: { not: null } } })).toBe(2);
  });

  it('lets a filter that names deletedAt reach deleted rows', async () => {
    await prisma.competitor.delete({ where: { id: 'ferry-pay' } });

    const { count } = await prisma.competitor.updateMany({
      where: { id: 'ferry-pay', deletedAt: { not: null } },
      data: { deletedAt: null },
    });

    expect(count).toBe(1);
  });
});
