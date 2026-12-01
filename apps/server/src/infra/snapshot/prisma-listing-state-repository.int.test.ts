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

const UNREADABLE_PRICE_LISTING = {
  title: 'Acme CRM',
  tagline: null,
  description: null,
  price: { text: 'Contact sales', amount: null, currency: null, period: null },
};

const DECIMAL_PRICE_LISTING = {
  title: 'Acme CRM',
  tagline: 'Simple CRM',
  description: 'Track leads',
  price: { text: '$39.5/yr', amount: 39.5, currency: 'USD', period: 'YEAR' as const },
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

  it('stores the raw payload', async () => {
    await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: { title: 'Acme CRM' } });

    const row = await raw.listingState.findFirstOrThrow({ where: { competitorId: 'acme-crm', hash: 'h1' } });

    expect(row.raw).toEqual({ title: 'Acme CRM' });
  });

  it.each([
    { shape: 'an unreadable price', listing: UNREADABLE_PRICE_LISTING },
    { shape: 'a decimal amount and a tagline', listing: DECIMAL_PRICE_LISTING },
  ])('gives back a listing with $shape as it was added', async ({ listing }) => {
    const added = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing, raw: {} });

    const found = await repository.find({ competitorId: 'acme-crm', hash: 'h1' });

    expect(added.listing).toEqual(listing);
    expect(found?.listing).toEqual(listing);
  });

  it('finds the state of the given hash', async () => {
    await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });
    await repository.add({ competitorId: 'acme-crm', hash: 'h2', listing: LISTING, raw: {} });

    const found = await repository.find({ competitorId: 'acme-crm', hash: 'h2' });

    expect(found?.hash).toBe('h2');
  });

  it('does not find the hash of another competitor', async () => {
    await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });

    expect(await repository.find({ competitorId: 'orbit-hr', hash: 'h1' })).toBeNull();
  });

  it('does not find a deleted state', async () => {
    const state = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });
    await raw.listingState.update({ where: { id: state.id }, data: { deletedAt: new Date() } });

    expect(await repository.find({ competitorId: 'acme-crm', hash: 'h1' })).toBeNull();
  });

  it('creates a state for each competitor that has the same hash', async () => {
    await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });

    await repository.add({ competitorId: 'orbit-hr', hash: 'h1', listing: LISTING, raw: {} });

    expect(await raw.listingState.count()).toBe(2);
  });

  it('returns the first state when the same hash is added a second time', async () => {
    const first = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: { n: 1 } });

    const second = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: { n: 2 } });

    expect(second).toEqual(first);
    expect(await raw.listingState.count()).toBe(1);
  });

  it('returns one state when the same hash is added at the same time', async () => {
    const [first, second] = await Promise.all([
      repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} }),
      repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} }),
    ]);

    expect(second).toEqual(first);
    expect(await raw.listingState.count()).toBe(1);
  });

  describe('find by ids', () => {
    it('finds the states of the given ids only', async () => {
      const first = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });
      await repository.add({ competitorId: 'acme-crm', hash: 'h2', listing: LISTING, raw: {} });
      const third = await repository.add({ competitorId: 'orbit-hr', hash: 'h3', listing: LISTING, raw: {} });

      const found = await repository.findByIds({ ids: [first.id, third.id] });

      expect(found).toHaveLength(2);
      expect(found).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: first.id, hash: 'h1' }),
          expect.objectContaining({ id: third.id, hash: 'h3' }),
        ]),
      );
    });

    it('finds nothing for no ids', async () => {
      await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });

      expect(await repository.findByIds({ ids: [] })).toEqual([]);
    });

    it('finds nothing for ids that do not exist', async () => {
      expect(await repository.findByIds({ ids: [987654] })).toEqual([]);
    });

    it('does not find a deleted state', async () => {
      const state = await repository.add({ competitorId: 'acme-crm', hash: 'h1', listing: LISTING, raw: {} });
      await raw.listingState.update({ where: { id: state.id }, data: { deletedAt: new Date() } });

      expect(await repository.findByIds({ ids: [state.id] })).toEqual([]);
    });
  });
});
