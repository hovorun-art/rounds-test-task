import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaCompetitorRepository } from './prisma-competitor-repository.js';

describe('PrismaCompetitorRepository', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let repository: PrismaCompetitorRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    repository = new PrismaCompetitorRepository({ prisma: raw.$extends(softDelete) as unknown as PrismaClient });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(() => raw.competitor.deleteMany());

  it('creates a row and answers its id and createdAt', async () => {
    const created = await repository.create({ id: 'acme-crm' });

    expect(created).toEqual({ id: 'acme-crm', createdAt: expect.any(Date) });
  });

  it('answers null when the id exists', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.create({ id: 'acme-crm' })).toBeNull();
  });

  it('answers null when the id exists as a deleted row', async () => {
    await repository.create({ id: 'acme-crm' });
    await repository.delete({ where: { id: 'acme-crm' } });

    expect(await repository.create({ id: 'acme-crm' })).toBeNull();
  });

  it('finds all rows that are not deleted, ordered by id', async () => {
    await repository.create({ id: 'orbit-hr' });
    await repository.create({ id: 'acme-crm' });
    await repository.create({ id: 'ferry-pay' });
    await repository.delete({ where: { id: 'ferry-pay' } });

    const listed = await repository.find({ where: {} });

    expect(listed).toEqual([
      { id: 'acme-crm', createdAt: expect.any(Date) },
      { id: 'orbit-hr', createdAt: expect.any(Date) },
    ]);
  });

  it('finds a row that is not deleted by its id', async () => {
    const created = await repository.create({ id: 'acme-crm' });
    await repository.create({ id: 'orbit-hr' });

    expect(await repository.find({ where: { id: 'acme-crm' } })).toEqual([created]);
  });

  it('finds nothing for an unknown id', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.find({ where: { id: 'orbit-hr' } })).toEqual([]);
  });

  it('finds nothing for a deleted row', async () => {
    await repository.create({ id: 'acme-crm' });
    await repository.delete({ where: { id: 'acme-crm' } });

    expect(await repository.find({ where: { id: 'acme-crm' } })).toEqual([]);
  });

  it('answers true when deleting a tracked id', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.delete({ where: { id: 'acme-crm' } })).toBe(true);
  });

  it('answers false when deleting an unknown id', async () => {
    expect(await repository.delete({ where: { id: 'acme-crm' } })).toBe(false);
  });

  it('answers false when deleting a row that is already deleted', async () => {
    await repository.create({ id: 'acme-crm' });
    await repository.delete({ where: { id: 'acme-crm' } });

    expect(await repository.delete({ where: { id: 'acme-crm' } })).toBe(false);
  });

  it('brings a deleted row back with the createdAt of its first add', async () => {
    const created = await repository.create({ id: 'acme-crm' });
    await repository.delete({ where: { id: 'acme-crm' } });

    const restored = await repository.update({ where: { id: 'acme-crm', deleted: true }, data: { deletedAt: null } });

    expect(restored).toEqual(created);
    expect(await repository.find({ where: {} })).toEqual([created]);
  });

  it('does not bring back an unknown id', async () => {
    expect(await repository.update({ where: { id: 'acme-crm', deleted: true }, data: { deletedAt: null } })).toBeNull();
  });

  it('does not bring back a row that is not deleted', async () => {
    await repository.create({ id: 'acme-crm' });

    expect(await repository.update({ where: { id: 'acme-crm', deleted: true }, data: { deletedAt: null } })).toBeNull();
  });
});
