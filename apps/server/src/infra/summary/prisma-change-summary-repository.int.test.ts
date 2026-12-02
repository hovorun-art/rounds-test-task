import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaChangeSummaryRepository } from './prisma-change-summary-repository.js';

const at = (iso: string) => new Date(iso);
const NOW = at('2026-12-02T12:00:00Z');
const LEASE_UNTIL = at('2026-12-02T12:02:00Z');

describe('PrismaChangeSummaryRepository', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let repository: PrismaChangeSummaryRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database.url }),
    });
    repository = new PrismaChangeSummaryRepository({
      prisma: raw.$extends(softDelete) as unknown as PrismaClient,
    });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await raw.competitor.createMany({
      data: [{ id: 'acme-crm' }, { id: 'orbit-hr' }],
    });
  });

  /** A changed poll of the competitor, started at the given time. */
  const aChangedPoll = (competitorId: string, startedAt = '2026-12-02T11:00:00Z') =>
    raw.snapshot.create({
      data: {
        competitorId,
        status: 'POLLED',
        changed: true,
        createdAt: at(startedAt),
      },
    });

  /** A changed poll with its summary row. */
  const aRow = async (
    competitorId: string,
    row: {
      source?: 'RULE' | 'LLM' | null;
      nextAttemptAt?: Date;
      startedAt?: string;
    } = {},
  ) => {
    const poll = await aChangedPoll(competitorId, row.startedAt);
    return raw.changeSummary.create({
      data: {
        snapshotId: poll.id,
        source: row.source ?? null,
        status: 'PENDING',
        nextAttemptAt: row.nextAttemptAt ?? at('2026-12-02T11:30:00Z'),
      },
    });
  };

  describe('create', () => {
    it('adds a row for a poll', async () => {
      const poll = await aChangedPoll('acme-crm');

      const row = await repository.create({
        snapshotId: poll.id,
        source: 'LLM',
        status: 'PENDING',
      });

      expect(row).toEqual({
        id: expect.any(Number),
        snapshotId: poll.id,
        source: 'LLM',
        status: 'PENDING',
        text: null,
        attempts: 0,
        nextAttemptAt: expect.any(Date),
      });
    });

    it('answers null when the poll already has a row', async () => {
      const poll = await aChangedPoll('acme-crm');
      await repository.create({
        snapshotId: poll.id,
        source: 'LLM',
        status: 'PENDING',
      });

      const row = await repository.create({
        snapshotId: poll.id,
        source: null,
        status: 'PENDING',
      });

      expect(row).toBeNull();
    });
  });

  describe('take', () => {
    it('leases the rows of the oldest polls up to the limit and counts an attempt on each', async () => {
      const first = await aRow('acme-crm');
      const second = await aRow('orbit-hr');
      await aRow('acme-crm');

      const taken = await repository.take({
        now: NOW,
        limit: 2,
        leaseUntil: LEASE_UNTIL,
      });

      expect(taken).toEqual([
        expect.objectContaining({
          id: first.id,
          attempts: 1,
          nextAttemptAt: LEASE_UNTIL,
          status: 'PENDING',
        }),
        expect.objectContaining({
          id: second.id,
          attempts: 1,
          nextAttemptAt: LEASE_UNTIL,
        }),
      ]);
    });

    it('does not take a row twice while its lease runs', async () => {
      await aRow('acme-crm');
      await repository.take({ now: NOW, limit: 1, leaseUntil: LEASE_UNTIL });

      const taken = await repository.take({
        now: NOW,
        limit: 1,
        leaseUntil: LEASE_UNTIL,
      });

      expect(taken).toEqual([]);
    });

    it('does not take a row that is not due yet', async () => {
      await aRow('acme-crm', { nextAttemptAt: at('2026-12-02T12:30:00Z') });

      const taken = await repository.take({
        now: NOW,
        limit: 5,
        leaseUntil: LEASE_UNTIL,
      });

      expect(taken).toEqual([]);
    });

    it('does not take a row of a removed competitor', async () => {
      await aRow('acme-crm');
      await raw.competitor.update({
        where: { id: 'acme-crm' },
        data: { deletedAt: NOW },
      });

      const taken = await repository.take({
        now: NOW,
        limit: 5,
        leaseUntil: LEASE_UNTIL,
      });

      expect(taken).toEqual([]);
    });

    it('does not take a row that is no longer pending', async () => {
      const row = await aRow('acme-crm');
      await raw.changeSummary.update({
        where: { id: row.id },
        data: { status: 'DONE' },
      });

      const taken = await repository.take({
        now: NOW,
        limit: 5,
        leaseUntil: LEASE_UNTIL,
      });

      expect(taken).toEqual([]);
    });
  });

  describe('park', () => {
    it('ends a waiting LLM row of an old poll as cap reached and moves the rest to the wake-up time', async () => {
      const old = await aRow('acme-crm', {
        source: 'LLM',
        startedAt: '2026-12-01T10:00:00Z',
      });
      const recent = await aRow('orbit-hr', {
        source: 'LLM',
        startedAt: '2026-12-02T11:00:00Z',
      });

      const parked = await repository.park({
        now: NOW,
        olderThan: at('2026-12-01T12:00:00Z'),
        waitUntil: at('2026-12-03T00:00:00Z'),
      });

      expect(parked).toEqual({ capReached: 1, waiting: 1 });
      expect(await raw.changeSummary.findMany({ orderBy: { id: 'asc' } })).toEqual([
        expect.objectContaining({ id: old.id, status: 'CAP_REACHED' }),
        expect.objectContaining({
          id: recent.id,
          status: 'PENDING',
          nextAttemptAt: at('2026-12-03T00:00:00Z'),
        }),
      ]);
    });

    it('leaves rows with no source, rows that are leased and rows of removed competitors', async () => {
      await aRow('acme-crm', {
        source: null,
        startedAt: '2026-12-01T10:00:00Z',
      });
      await aRow('acme-crm', { source: 'LLM', nextAttemptAt: LEASE_UNTIL });
      await aRow('orbit-hr', { source: 'LLM' });
      await raw.competitor.update({
        where: { id: 'orbit-hr' },
        data: { deletedAt: NOW },
      });

      const parked = await repository.park({
        now: NOW,
        olderThan: at('2026-12-01T12:00:00Z'),
        waitUntil: at('2026-12-03T00:00:00Z'),
      });

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
    });
  });

  describe('update', () => {
    it('changes a row while it holds the lease', async () => {
      const row = await aRow('acme-crm');

      const count = await repository.update({
        where: {
          id: row.id,
          status: 'PENDING',
          nextAttemptAt: row.nextAttemptAt,
        },
        data: {
          status: 'DONE',
          source: 'LLM',
          text: 'The tagline now stresses speed.',
        },
      });

      expect(count).toBe(1);
      expect(await repository.find({ where: { snapshotId: row.snapshotId } })).toEqual([
        expect.objectContaining({
          status: 'DONE',
          source: 'LLM',
          text: 'The tagline now stresses speed.',
        }),
      ]);
    });

    it('changes nothing once the lease was renewed by another take', async () => {
      const row = await aRow('acme-crm');

      const count = await repository.update({
        where: { id: row.id, status: 'PENDING', nextAttemptAt: LEASE_UNTIL },
        data: { status: 'DONE' },
      });

      expect(count).toBe(0);
    });
  });
});
