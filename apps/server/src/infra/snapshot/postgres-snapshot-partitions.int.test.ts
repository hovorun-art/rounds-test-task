import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaChangeSummaryRepository } from '../summary/prisma-change-summary-repository.js';
import { PostgresSnapshotPartitions } from './postgres-snapshot-partitions.js';
import { PrismaSnapshotRepository } from './prisma-snapshot-repository.js';

const at = (iso: string) => new Date(iso);
/** Day 2 and everything before it has ended by this time, day 3 has not. */
const END_OF_DAY_2 = at('2026-09-03T00:00:00Z');

describe('PostgresSnapshotPartitions', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let partitions: PostgresSnapshotPartitions;
  let snapshots: PrismaSnapshotRepository;
  let summaries: PrismaChangeSummaryRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    const prisma = raw.$extends(softDelete) as unknown as PrismaClient;
    partitions = new PostgresSnapshotPartitions({ prisma });
    snapshots = new PrismaSnapshotRepository({ prisma });
    summaries = new PrismaChangeSummaryRepository({ prisma });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await dropDaysOfTheTests();
    await raw.competitor.createMany({ data: [{ id: 'acme-crm' }, { id: 'ferry-pay' }] });
  });

  /** A changed poll of the competitor started at the given time, with a done summary unless told otherwise. */
  const aPoll = async (req: {
    competitorId?: string;
    startedAt: string;
    summary?: 'DONE' | 'PENDING';
    stateId?: number;
    beforeStateId?: number;
  }) => {
    await database.addDays([req.startedAt.slice(0, 10)]);
    const poll = (await snapshots.create({ competitorId: req.competitorId ?? 'acme-crm', startedAt: at(req.startedAt) }))!;
    await snapshots.update({
      where: { id: poll.id },
      data: {
        status: 'POLLED',
        fetchedAt: at(req.startedAt),
        outcome: 'LISTED',
        failure: null,
        stateId: req.stateId ?? null,
        changed: true,
        missing: [],
      },
    });
    const summary = await summaries.create({
      snapshotId: poll.id,
      snapshotCreatedAt: poll.createdAt,
      beforeStateId: req.beforeStateId,
      afterStateId: req.stateId,
      source: 'LLM',
      status: req.summary ?? 'DONE',
    });
    return { poll, summary: summary! };
  };

  /** A state created and last used at the given time unless `usedAt` says otherwise. */
  const aState = (hash: string, createdAt: string, usedAt = createdAt) =>
    raw.listingState.create({ data: { competitorId: 'acme-crm', hash, raw: {}, createdAt: at(createdAt), usedAt: at(usedAt) } });

  const pollCount = () => raw.snapshot.count();
  const summaryCount = () => raw.changeSummary.count();
  const partitionNames = async (like: string) =>
    (
      await raw.$queryRaw<{ name: string }[]>`
        SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
        WHERE i.inhparent = 'snapshots'::regclass AND c.relname LIKE ${like} ORDER BY c.relname`
    ).map(({ name }) => name);
  const partitionDays = () => partitionNames('snapshots_2026_09_%');

  /** Emptying the tables keeps the partitions, so the days the tests make or expire are dropped before each test. */
  const dropDaysOfTheTests = () =>
    raw.$executeRawUnsafe(`
      DO $$ DECLARE name text; BEGIN
        FOR name IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
          WHERE i.inhparent = 'snapshots'::regclass AND (c.relname LIKE 'snapshots_2026_09_%' OR c.relname LIKE 'snapshots_2030_%')
        LOOP EXECUTE format('ALTER TABLE snapshots DETACH PARTITION %I', name); EXECUTE format('DROP TABLE %I', name); END LOOP;
      END $$`);

  /** Runs `during` while another connection holds the advisory lock the partition changes take. */
  const whileTheLockIsHeld = (during: () => Promise<void>) =>
    raw.$transaction(
      async (transaction) => {
        await transaction.$executeRawUnsafe('SELECT pg_advisory_xact_lock(727401)');
        await during();
      },
      { timeout: 30_000 },
    );

  /** Starts `during` while a poll's mark of the state is not committed, and commits once `during` waits on that row. */
  const whileTheStateIsMarked = async <T>(stateId: number, during: () => Promise<T>): Promise<T> => {
    let running: Promise<T> | undefined;
    await raw.$transaction(
      async (transaction) => {
        await transaction.listingState.update({ where: { id: stateId }, data: { usedAt: at('2026-09-05T00:00:00Z') } });
        running = during();
        await waitUntilARowLockIsAwaited();
      },
      { timeout: 30_000 },
    );
    return running!;
  };

  /** Starts `during` while a poll's mark of the banner is not committed, and commits once `during` waits on that row. */
  const whileTheBannerIsMarked = async <T>(bannerId: number, during: () => Promise<T>): Promise<T> => {
    let running: Promise<T> | undefined;
    await raw.$transaction(
      async (transaction) => {
        await transaction.banner.update({ where: { id: bannerId }, data: { lastSeenAt: at('2026-09-05T00:00:00Z') } });
        running = during();
        await waitUntilARowLockIsAwaited();
      },
      { timeout: 30_000 },
    );
    return running!;
  };

  const waitUntilARowLockIsAwaited = async (): Promise<void> => {
    await expect
      .poll(async () => {
        const [row] = await raw.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock'`;
        return row!.waiting;
      }, { timeout: 10_000, interval: 20 })
      .toBe(1);
  };

  describe('making days', () => {
    it('Polls are stored on any day: makes every missing day up to the days ahead', async () => {
      const result = await partitions.makeDays({ today: at('2030-03-01T10:00:00Z'), daysAhead: 2 });

      expect(result).toEqual({ made: ['2030-03-01', '2030-03-02', '2030-03-03'] });
      const poll = await snapshots.create({ competitorId: 'acme-crm', startedAt: at('2030-03-03T23:59:59Z') });
      expect(poll).not.toBeNull();
    });

    it('makes only the days that are missing', async () => {
      await partitions.makeDays({ today: at('2030-06-01T10:00:00Z'), daysAhead: 1 });

      const result = await partitions.makeDays({ today: at('2030-06-01T23:00:00Z'), daysAhead: 2 });

      expect(result).toEqual({ made: ['2030-06-03'] });
    });

    it('makes each day once when two runs make days at once', async () => {
      const results = await Promise.all([
        partitions.makeDays({ today: at('2030-09-01T10:00:00Z'), daysAhead: 1 }),
        partitions.makeDays({ today: at('2030-09-01T10:00:00Z'), daysAhead: 1 }),
      ]);

      expect(results.flatMap(({ made }) => made).sort()).toEqual(['2030-09-01', '2030-09-02']);
    });
  });

  describe('a lock held by another process', () => {
    it('deletes no banner when the lock stays held', async () => {
      await raw.banner.create({ data: { competitorId: 'acme-crm', text: 'Black Friday', lastSeenAt: at('2026-08-01T00:00:00Z') } });

      await whileTheLockIsHeld(async () => {
        await expect(partitions.deleteOldBanners({ before: at('2026-09-03T00:00:00Z') })).rejects.toThrow(/lock timeout/);
      });

      expect(await raw.banner.count()).toBe(1);
    }, 20_000);

    it('makes nothing when the lock stays held', async () => {
      await whileTheLockIsHeld(async () => {
        await expect(partitions.makeDays({ today: at('2030-03-01T10:00:00Z'), daysAhead: 2 })).rejects.toThrow(/lock timeout/);
      });

      expect(await partitionNames('snapshots_2030_%')).toEqual([]);
    }, 20_000);

    it('drops nothing when the lock stays held', async () => {
      await aPoll({ startedAt: '2026-09-02T10:00:00Z' });

      await whileTheLockIsHeld(async () => {
        await expect(partitions.expireDays({ before: END_OF_DAY_2 })).rejects.toThrow(/lock timeout/);
      });

      expect(await partitionDays()).toEqual(['snapshots_2026_09_02']);
      expect(await pollCount()).toBe(1);
    }, 20_000);
  });

  describe('expiring days', () => {
    it('An expired day is deleted at midnight', async () => {
      await aPoll({ startedAt: '2026-09-01T10:00:00Z' });
      await aPoll({ startedAt: '2026-09-02T10:00:00Z' });
      await aPoll({ startedAt: '2026-09-03T10:00:00Z' });

      const result = await partitions.expireDays({ before: END_OF_DAY_2 });

      expect(result).toEqual({ expired: ['2026-09-01', '2026-09-02'] });
      expect(await pollCount()).toBe(1);
      expect(await partitionDays()).toEqual(['snapshots_2026_09_03']);
    });

    it('Polls within the retention are kept', async () => {
      await aPoll({ startedAt: '2026-09-02T23:59:59Z' });

      const result = await partitions.expireDays({ before: at('2026-09-02T23:59:59Z') });

      expect(result).toEqual({ expired: [] });
      expect(await pollCount()).toBe(1);
    });

    it('expires a day that ended exactly at the time', async () => {
      await aPoll({ startedAt: '2026-09-01T10:00:00Z' });
      await aPoll({ startedAt: '2026-09-02T10:00:00Z' });

      const result = await partitions.expireDays({ before: at('2026-09-02T00:00:00Z') });

      expect(result).toEqual({ expired: ['2026-09-01'] });
      expect(await pollCount()).toBe(1);
    });

    it('drops a day once when two runs expire it at once', async () => {
      await aPoll({ startedAt: '2026-09-02T10:00:00Z' });

      const results = await Promise.all([
        partitions.expireDays({ before: END_OF_DAY_2 }),
        partitions.expireDays({ before: END_OF_DAY_2 }),
      ]);

      expect(results.flatMap(({ expired }) => expired)).toEqual(['2026-09-02']);
      expect(await partitionDays()).not.toContain('snapshots_2026_09_02');
    });

    it('keeps the summary of a poll started exactly at the next midnight', async () => {
      const kept = await aPoll({ startedAt: '2026-09-03T00:00:00Z' });

      await partitions.expireDays({ before: END_OF_DAY_2 });

      expect(await raw.changeSummary.findMany()).toEqual([expect.objectContaining({ id: kept.summary.id })]);
    });

    it('Summary deleted with its poll', async () => {
      await aPoll({ startedAt: '2026-09-02T10:00:00Z' });
      const kept = await aPoll({ startedAt: '2026-09-03T10:00:00Z' });

      await partitions.expireDays({ before: END_OF_DAY_2 });

      expect(await raw.changeSummary.findMany()).toEqual([expect.objectContaining({ id: kept.summary.id })]);
    });

    it('A waiting summary expires with its poll', async () => {
      await aPoll({ competitorId: 'ferry-pay', startedAt: '2026-09-02T10:00:00Z', summary: 'PENDING' });
      await raw.competitor.update({ where: { id: 'ferry-pay' }, data: { deletedAt: at('2026-09-02T11:00:00Z') } });

      await partitions.expireDays({ before: END_OF_DAY_2 });

      expect(await pollCount()).toBe(0);
      expect(await summaryCount()).toBe(0);
    });

    it('expires nothing when no day is old enough', async () => {
      await aPoll({ startedAt: '2026-09-03T10:00:00Z' });

      const result = await partitions.expireDays({ before: at('2026-01-01T00:00:00Z') });

      expect(result).toEqual({ expired: [] });
    });

    it('Summary deleted while worked on: the summarizer writing to it changes nothing', async () => {
      const { summary } = await aPoll({ startedAt: '2026-09-02T10:00:00Z', summary: 'PENDING' });
      await raw.changeSummary.update({ where: { id: summary.id }, data: { nextAttemptAt: at('2026-09-02T10:00:00Z') } });
      const leaseUntil = at('2026-09-02T10:05:00Z');
      const [taken] = await summaries.take({ now: at('2026-09-02T10:01:00Z'), limit: 1, leaseUntil });
      expect(taken!.id).toBe(summary.id);

      await partitions.expireDays({ before: END_OF_DAY_2 });
      const changed = await summaries.update({
        where: { id: summary.id, status: 'PENDING', nextAttemptAt: leaseUntil },
        data: { status: 'DONE', text: 'Late text' },
      });

      expect(changed).toBe(0);
      expect(await summaryCount()).toBe(0);
    });
  });

  describe('deleting unused listing states', () => {
    const OLD = '2026-08-01T00:00:00Z';
    const RETENTION_START = at('2026-09-03T00:00:00Z');

    it('Unused listing states are deleted', async () => {
      await aState('unused', OLD);
      const recent = await aState('recent', '2026-09-05T00:00:00Z');

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 1 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([recent.id]);
    });

    it('A used listing state is kept', async () => {
      const used = await aState('used', OLD);
      const { summary } = await aPoll({ startedAt: '2026-09-04T10:00:00Z', stateId: used.id });
      await raw.changeSummary.update({ where: { id: summary.id }, data: { afterStateId: null } });

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 0 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([used.id]);
    });

    it('A listing state found again is kept', async () => {
      const found = await aState('found-again', OLD, '2026-09-05T00:00:00Z');

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 0 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([found.id]);
    });

    it('A listing a summary compares with is kept', async () => {
      const before = await aState('before', OLD);
      await aPoll({ startedAt: '2026-09-04T10:00:00Z', beforeStateId: before.id });

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 0 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([before.id]);
    });

    it('keeps a state a kept summary has as its listing after, with no poll on it', async () => {
      const after = await aState('after', OLD);
      const { poll } = await aPoll({ startedAt: '2026-09-04T10:00:00Z', stateId: after.id });
      await raw.snapshot.updateMany({ where: { id: poll.id }, data: { stateId: null } });

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 0 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([after.id]);
    });

    it('keeps a state a poll marks used while the delete runs', async () => {
      const marked = await aState('marked', OLD);

      const result = await whileTheStateIsMarked(marked.id, () => partitions.deleteUnusedStates({ before: RETENTION_START }));

      expect(result).toEqual({ deleted: 0 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([marked.id]);
    });

    it('keeps a state used exactly at the time', async () => {
      const boundary = await aState('boundary', OLD, '2026-09-03T00:00:00Z');

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 0 });
      expect((await raw.listingState.findMany()).map((state) => state.id)).toEqual([boundary.id]);
    });

    it('deletes a state only an expired day used, after that day is dropped', async () => {
      const state = await aState('seen-once', OLD);
      await aPoll({ startedAt: '2026-09-02T10:00:00Z', stateId: state.id });

      await partitions.expireDays({ before: END_OF_DAY_2 });
      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 1 });
      expect(await raw.listingState.count()).toBe(0);
    });

    it('deletes every unused state, however many batches they take', async () => {
      await raw.listingState.createMany({
        data: Array.from({ length: 2050 }, (_, index) => ({
          competitorId: 'acme-crm',
          hash: `h${index}`,
          raw: {},
          createdAt: at(OLD),
          usedAt: at(OLD),
        })),
      });

      const result = await partitions.deleteUnusedStates({ before: RETENTION_START });

      expect(result).toEqual({ deleted: 2050 });
      expect(await raw.listingState.count()).toBe(0);
    });
  });

  describe('deleting old banners', () => {
    const RETENTION_START = at('2026-09-03T00:00:00Z');
    const aBanner = (banner: { text: string; lastSeenAt: string; competitorId?: string; deletedAt?: string }) =>
      raw.banner.create({
        data: {
          competitorId: banner.competitorId ?? 'acme-crm',
          text: banner.text,
          lastSeenAt: at(banner.lastSeenAt),
          deletedAt: banner.deletedAt === undefined ? null : at(banner.deletedAt),
        },
      });

    describe('Old banners are deleted', () => {
      it('deletes the banners of every competitor last seen before the time', async () => {
        await aBanner({ text: 'Black Friday', lastSeenAt: '2026-08-01T00:00:00Z' });
        await aBanner({ text: 'Rated #1', lastSeenAt: '2026-08-01T00:00:00Z', competitorId: 'ferry-pay' });

        const result = await partitions.deleteOldBanners({ before: RETENTION_START });

        expect(result).toEqual({ deleted: 2 });
        expect(await raw.banner.count()).toBe(0);
      });

      it('deletes a banner seen just before the time', async () => {
        await aBanner({ text: 'Black Friday', lastSeenAt: '2026-09-02T23:59:59.999Z' });

        const result = await partitions.deleteOldBanners({ before: RETENTION_START });

        expect(result).toEqual({ deleted: 1 });
        expect(await raw.banner.count()).toBe(0);
      });

      it('hard-deletes an old banner that is already soft-deleted', async () => {
        await aBanner({ text: 'Removed', lastSeenAt: '2026-08-01T00:00:00Z', deletedAt: '2026-08-02T00:00:00Z' });

        const result = await partitions.deleteOldBanners({ before: RETENTION_START });

        expect(result).toEqual({ deleted: 1 });
        expect(await raw.banner.count()).toBe(0);
      });

      it('lets a deleted banner be added again', async () => {
        await aBanner({ text: 'Black Friday', lastSeenAt: '2026-08-01T00:00:00Z' });

        await partitions.deleteOldBanners({ before: RETENTION_START });

        await expect(aBanner({ text: 'Black Friday', lastSeenAt: '2026-09-06T00:00:00Z' })).resolves.toMatchObject({
          text: 'Black Friday',
        });
      });
    });

    describe('Banners seen within the retention are kept', () => {
      it('keeps a banner seen exactly at the time', async () => {
        await aBanner({ text: 'Spring sale', lastSeenAt: '2026-09-03T00:00:00Z' });

        const result = await partitions.deleteOldBanners({ before: RETENTION_START });

        expect(result).toEqual({ deleted: 0 });
        expect(await raw.banner.count()).toBe(1);
      });

      it('keeps a banner a poll marks seen while the delete runs', async () => {
        const marked = await aBanner({ text: 'Spring sale', lastSeenAt: '2026-08-01T00:00:00Z' });

        const result = await whileTheBannerIsMarked(marked.id, () => partitions.deleteOldBanners({ before: RETENTION_START }));

        expect(result).toEqual({ deleted: 0 });
        expect(await raw.banner.count()).toBe(1);
      });
    });
  });
});
