import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaListingStateRepository } from './prisma-listing-state-repository.js';

const LISTING = {
  title: 'Acme CRM',
  tagline: null,
  description: 'Track leads',
  price: { text: '$39/mo', amount: 39, currency: 'USD', period: 'MONTH' as const },
};

describe('PrismaListingStateRepository', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let repository: PrismaListingStateRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    repository = new PrismaListingStateRepository({ prisma: raw.$extends(softDelete) as unknown as PrismaClient });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await raw.competitor.createMany({ data: [{ id: 'acme-crm' }, { id: 'orbit-hr' }] });
  });

  it('finds a state by competitor and hash, with its listing', async () => {
    await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: { title: 'Acme CRM' } });

    const found = await repository.find({ competitorId: 'acme-crm', hash: 'h1' });

    expect(found).toEqual({ id: expect.any(Number), competitorId: 'acme-crm', hash: 'h1', listing: LISTING });
  });

  it('does not find the hash of another competitor', async () => {
    await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });

    expect(await repository.find({ competitorId: 'orbit-hr', hash: 'h1' })).toBeNull();
  });

  it('returns the first state when the same hash is added a second time', async () => {
    const first = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: { n: 1 } });

    const second = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: { n: 2 } });

    expect(second).toEqual(first);
    expect(await raw.listingState.count()).toBe(1);
  });

  it('finds states by ids', async () => {
    const first = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });
    await repository.add({ competitorId: 'acme-crm', hash: 'h2', listing: LISTING, raw: {} });
    const third = await repository.add({ competitorId: 'orbit-hr', hash: 'h3', listing: LISTING, raw: {} });

    const found = await repository.findByIds({ ids: [first.id, third.id] });

    expect(found.map((state) => state.hash).sort()).toEqual(['h1', 'h3']);
  });
});
