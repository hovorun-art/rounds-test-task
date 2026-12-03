import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaBannerRepository } from './prisma-banner-repository.js';

const AT_10_00 = new Date('2026-12-03T10:00:00.000Z');
const AT_10_05 = new Date('2026-12-03T10:05:00.000Z');

describe('PrismaBannerRepository', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let repository: PrismaBannerRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    repository = new PrismaBannerRepository({ prisma: raw.$extends(softDelete) as unknown as PrismaClient });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await raw.competitor.createMany({ data: [{ id: 'acme-crm' }, { id: 'orbit-hr' }] });
  });

  it('creates a banner and answers it', async () => {
    const created = await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 });

    expect(created).toEqual({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 });
  });

  it('answers null when the competitor already has the text', async () => {
    await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 });

    const created = await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_05 });

    expect(created).toBeNull();
  });

  it('keeps the same text of two competitors apart', async () => {
    await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 });

    await repository.create({ competitorId: 'orbit-hr', text: 'Spring sale', lastSeenAt: AT_10_00 });

    expect(await raw.banner.count({ where: { text: 'Spring sale' } })).toBe(2);
  });

  it('rejects a banner of an unknown competitor', async () => {
    await expect(
      repository.create({ competitorId: 'ferry-pay', text: 'Spring sale', lastSeenAt: AT_10_00 }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('moves the last-seen time of a banner seen before it', async () => {
    await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 });

    const changed = await repository.update({
      where: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: { lt: AT_10_05 } },
      data: { lastSeenAt: AT_10_05 },
    });

    expect(changed).toBe(1);
    expect(await repository.find({ where: { competitorId: 'acme-crm' }, order: { by: 'lastSeenAt', direction: 'desc' } }))
      .toEqual([{ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_05 }]);
  });

  it('leaves a banner seen later as it is', async () => {
    await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_05 });

    const changed = await repository.update({
      where: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: { lt: AT_10_00 } },
      data: { lastSeenAt: AT_10_00 },
    });

    expect(changed).toBe(0);
    expect((await raw.banner.findFirstOrThrow()).lastSeenAt).toEqual(AT_10_05);
  });

  it('leaves a banner seen at the same time as it is', async () => {
    await repository.create({ competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_05 });

    const changed = await repository.update({
      where: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: { lt: AT_10_05 } },
      data: { lastSeenAt: AT_10_05 },
    });

    expect(changed).toBe(0);
  });

  it('moves only the banner of that competitor and text', async () => {
    await raw.banner.createMany({
      data: [
        { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 },
        { competitorId: 'acme-crm', text: 'Webinar Thursday', lastSeenAt: AT_10_00 },
        { competitorId: 'orbit-hr', text: 'Spring sale', lastSeenAt: AT_10_00 },
      ],
    });

    await repository.update({
      where: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: { lt: AT_10_05 } },
      data: { lastSeenAt: AT_10_05 },
    });

    expect(await raw.banner.count({ where: { lastSeenAt: AT_10_00 } })).toBe(2);
  });

  describe('a deleted banner', () => {
    beforeEach(async () => {
      await raw.banner.create({
        data: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00, deletedAt: AT_10_00 },
      });
    });

    it('does not move a deleted banner', async () => {
      const changed = await repository.update({
        where: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: { lt: AT_10_05 } },
        data: { lastSeenAt: AT_10_05 },
      });

      expect(changed).toBe(0);
    });

    it('does not find a deleted banner', async () => {
      const found = await repository.find({ where: { competitorId: 'acme-crm' }, order: { by: 'lastSeenAt', direction: 'desc' } });

      expect(found).toEqual([]);
    });
  });

  it('finds the banners of a competitor seen since a time, newest first', async () => {
    await raw.banner.createMany({
      data: [
        { competitorId: 'acme-crm', text: 'Black Friday', lastSeenAt: new Date('2026-12-02T09:00:00.000Z') },
        { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 },
        { competitorId: 'acme-crm', text: 'Webinar Thursday', lastSeenAt: AT_10_05 },
        { competitorId: 'orbit-hr', text: 'Rated #1', lastSeenAt: AT_10_05 },
      ],
    });

    const found = await repository.find({
      where: { competitorId: 'acme-crm', lastSeenAt: { gte: AT_10_00 } },
      order: { by: 'lastSeenAt', direction: 'desc' },
    });

    expect(found.map((banner) => banner.text)).toEqual(['Webinar Thursday', 'Spring sale']);
  });
});
