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
    await database.addDays(['2026-12-01', '2026-12-02', '2026-12-03']);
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

  /** A changed poll of the competitor, finished at the given time. */
  const aChangedPoll = (competitorId: string, startedAt = '2026-12-02T11:00:00Z') =>
    raw.snapshot.create({
      data: {
        competitorId,
        status: 'POLLED',
        changed: true,
        createdAt: at(startedAt),
        fetchedAt: at(startedAt),
      },
    });

  /** A listing state of the competitor. */
  const aState = (competitorId: string, hash: string) => raw.listingState.create({ data: { competitorId, hash, raw: {} } });

  interface RowFields {
    source?: 'RULE' | 'LLM';
    nextAttemptAt?: Date;
    startedAt?: string;
  }

  /** The pending summary row of a poll that exists already, due before NOW unless told otherwise. */
  const aRowOf = (poll: { id: bigint; createdAt: Date }, row: RowFields = {}) =>
    raw.changeSummary.create({
      data: {
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        source: row.source ?? 'LLM',
        status: 'PENDING',
        nextAttemptAt: row.nextAttemptAt ?? at('2026-12-02T11:30:00Z'),
      },
    });

  /** A changed poll with its summary row. */
  const aRow = async (competitorId: string, row: RowFields = {}) =>
    aRowOf(await aChangedPoll(competitorId, row.startedAt), row);

  const takeOne = () => repository.take({ now: NOW, limit: 1, leaseUntil: LEASE_UNTIL });
  const takeMany = () => repository.take({ now: NOW, limit: 5, leaseUntil: LEASE_UNTIL });

  const parkAll = (olderThan = '2026-12-01T12:00:00Z') =>
    repository.park({
      now: NOW,
      olderThan: at(olderThan),
      waitUntil: at('2026-12-03T00:00:00Z'),
    });

  describe('create', () => {
    it('adds a row for a poll', async () => {
      const poll = await aChangedPoll('acme-crm');

      const row = await repository.create({
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        source: 'LLM',
        status: 'PENDING',
      });

      expect(row).toEqual({
        id: expect.any(Number),
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        beforeStateId: null,
        afterStateId: null,
        kinds: [],
        source: 'LLM',
        status: 'PENDING',
        text: null,
        attempts: 0,
        nextAttemptAt: expect.any(Date),
      });
    });

    it('adds a row with its pair and the kinds code wrote', async () => {
      const poll = await aChangedPoll('acme-crm');
      const before = await aState('acme-crm', 'hash-a');
      const after = await aState('acme-crm', 'hash-b');

      const row = await repository.create({
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        beforeStateId: before.id,
        afterStateId: after.id,
        kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
        source: 'RULE',
        status: 'DONE',
      });

      expect(row).toMatchObject({
        beforeStateId: before.id,
        afterStateId: after.id,
        kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
        source: 'RULE',
        status: 'DONE',
      });
    });

    it('adds a done row with the text it reuses', async () => {
      const poll = await aChangedPoll('acme-crm');

      const row = await repository.create({
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        source: 'LLM',
        status: 'DONE',
        text: 'Tagline now B',
      });

      expect(row).toMatchObject({ source: 'LLM', status: 'DONE', text: 'Tagline now B' });
    });

    it('answers null when the poll already has a row', async () => {
      const poll = await aChangedPoll('acme-crm');
      await repository.create({
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        source: 'LLM',
        status: 'PENDING',
      });

      const row = await repository.create({
        snapshotId: poll.id,
        snapshotCreatedAt: poll.createdAt,
        source: 'LLM',
        status: 'PENDING',
      });

      expect(row).toBeNull();
    });

    it('rethrows when the poll does not exist', async () => {
      const create = repository.create({
        snapshotId: 999_999n,
        snapshotCreatedAt: at('2026-12-02T11:00:00Z'),
        source: 'LLM',
        status: 'PENDING',
      });

      await expect(create).rejects.toThrow();
    });
  });

  describe('find', () => {
    it('answers the rows of the given polls by id ascending', async () => {
      const first = await aRow('acme-crm');
      await aRow('orbit-hr');
      const third = await aRow('acme-crm');

      const rows = await repository.find({
        where: { snapshotId: { in: [third.snapshotId, first.snapshotId] } },
      });

      expect(rows.map((row) => row.id)).toEqual([first.id, third.id]);
    });

    it('answers only the rows with the given status', async () => {
      await aRow('acme-crm');
      const done = await aRow('orbit-hr');
      await raw.changeSummary.update({ where: { id: done.id }, data: { status: 'DONE' } });

      const rows = await repository.find({ where: { status: 'DONE' } });

      expect(rows.map((row) => row.id)).toEqual([done.id]);
    });

    it('answers at most the limit', async () => {
      const first = await aRow('acme-crm');
      await aRow('orbit-hr');

      const rows = await repository.find({ where: {}, limit: 1 });

      expect(rows.map((row) => row.id)).toEqual([first.id]);
    });

    it('answers the done LLM rows of one pair', async () => {
      const a = await aState('acme-crm', 'hash-a');
      const b = await aState('acme-crm', 'hash-b');
      const c = await aState('acme-crm', 'hash-c');
      const pair = { beforeStateId: a.id, afterStateId: b.id };
      const waiting = await aRow('acme-crm');
      const byCode = await aRow('acme-crm');
      const reversed = await aRow('acme-crm');
      const otherAfter = await aRow('acme-crm');
      const otherBefore = await aRow('acme-crm');
      const done = await aRow('acme-crm');
      await raw.changeSummary.update({ where: { id: waiting.id }, data: pair });
      await raw.changeSummary.update({ where: { id: byCode.id }, data: { ...pair, source: 'RULE', status: 'DONE' } });
      await raw.changeSummary.update({
        where: { id: reversed.id },
        data: { beforeStateId: b.id, afterStateId: a.id, status: 'DONE', text: 'Tagline back to A' },
      });
      await raw.changeSummary.update({
        where: { id: otherAfter.id },
        data: { beforeStateId: a.id, afterStateId: c.id, status: 'DONE', text: 'Tagline now C' },
      });
      await raw.changeSummary.update({
        where: { id: otherBefore.id },
        data: { beforeStateId: c.id, afterStateId: b.id, status: 'DONE', text: 'Tagline from C to B' },
      });
      await raw.changeSummary.update({ where: { id: done.id }, data: { ...pair, status: 'DONE', text: 'Tagline now B' } });

      const rows = await repository.find({ where: { ...pair, status: 'DONE', source: 'LLM' } });

      expect(rows.map((row) => row.text)).toEqual(['Tagline now B']);
    });

    it('leaves out a deleted row', async () => {
      const deleted = await aRow('acme-crm');
      const kept = await aRow('orbit-hr');
      await raw.changeSummary.update({ where: { id: deleted.id }, data: { deletedAt: NOW } });

      const rows = await repository.find({ where: {} });

      expect(rows.map((row) => row.id)).toEqual([kept.id]);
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

    it('answers a taken row with every field', async () => {
      const before = await aState('acme-crm', 'hash-a');
      const after = await aState('acme-crm', 'hash-b');
      const row = await aRow('acme-crm', { source: 'LLM' });
      await raw.changeSummary.update({
        where: { id: row.id },
        data: { beforeStateId: before.id, afterStateId: after.id, kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'] },
      });

      const taken = await takeOne();

      expect(taken).toEqual([
        {
          id: row.id,
          snapshotId: row.snapshotId,
          snapshotCreatedAt: row.snapshotCreatedAt,
          beforeStateId: before.id,
          afterStateId: after.id,
          kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
          source: 'LLM',
          status: 'PENDING',
          text: null,
          attempts: 1,
          nextAttemptAt: LEASE_UNTIL,
        },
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

    it('Taken again after a crash', async () => {
      const row = await aRow('acme-crm');
      await takeOne();

      const taken = await repository.take({
        now: at('2026-12-02T12:03:00Z'),
        limit: 1,
        leaseUntil: at('2026-12-02T12:05:00Z'),
      });

      expect(taken).toEqual([expect.objectContaining({ id: row.id, attempts: 2 })]);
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

    it('takes the row of the oldest poll first, whatever the order the rows were written in', async () => {
      const olderPoll = await aChangedPoll('acme-crm');
      await aRow('orbit-hr');
      const olderRow = await aRowOf(olderPoll);

      const taken = await takeOne();

      expect(taken.map((row) => row.id)).toEqual([olderRow.id]);
    });

    it('takes a row that is due exactly now', async () => {
      const row = await aRow('acme-crm', { nextAttemptAt: NOW });

      const taken = await takeMany();

      expect(taken.map((taken) => taken.id)).toEqual([row.id]);
    });

    it('does not take a row of a deleted poll', async () => {
      const row = await aRow('acme-crm');
      await raw.snapshot.updateMany({ where: { id: row.snapshotId }, data: { deletedAt: NOW } });

      const taken = await takeMany();

      expect(taken).toEqual([]);
    });

    it('does not take a deleted row', async () => {
      const row = await aRow('acme-crm');
      await raw.changeSummary.update({ where: { id: row.id }, data: { deletedAt: NOW } });

      const taken = await takeMany();

      expect(taken).toEqual([]);
    });

    it('takes the rows of a competitor that was removed and added again', async () => {
      const row = await aRow('acme-crm');
      await raw.competitor.update({ where: { id: 'acme-crm' }, data: { deletedAt: NOW } });
      await raw.competitor.update({ where: { id: 'acme-crm' }, data: { deletedAt: null } });

      const taken = await takeMany();

      expect(taken.map((taken) => taken.id)).toEqual([row.id]);
    });

    it('gives two takes at the same time different rows', async () => {
      const first = await aRow('acme-crm');
      const second = await aRow('orbit-hr');

      const [one, other] = await Promise.all([takeOne(), takeOne()]);

      expect([...one, ...other].map((row) => row.id)).toEqual(expect.arrayContaining([first.id, second.id]));
      expect(one).toHaveLength(1);
      expect(other).toHaveLength(1);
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

    it('leaves a pending row of code', async () => {
      await aRow('acme-crm', { source: 'RULE', startedAt: '2026-12-01T10:00:00Z' });

      const parked = await parkAll();

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
    });

    it('leaves a deleted row', async () => {
      const row = await aRow('acme-crm', { source: 'LLM', startedAt: '2026-12-01T10:00:00Z' });
      await raw.changeSummary.update({ where: { id: row.id }, data: { deletedAt: NOW } });

      const parked = await parkAll();

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
    });

    it('leaves a row that is leased', async () => {
      await aRow('acme-crm', { source: 'LLM', nextAttemptAt: LEASE_UNTIL });

      const parked = await parkAll();

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
    });

    it('leaves the row of a removed competitor', async () => {
      await aRow('orbit-hr', { source: 'LLM' });
      await raw.competitor.update({ where: { id: 'orbit-hr' }, data: { deletedAt: NOW } });

      const parked = await parkAll();

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
    });

    it('leaves the row of a deleted poll', async () => {
      const row = await aRow('acme-crm', { source: 'LLM', startedAt: '2026-12-01T10:00:00Z' });
      await raw.snapshot.updateMany({ where: { id: row.snapshotId }, data: { deletedAt: NOW } });

      const parked = await parkAll();

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
    });

    it('leaves a row that is no longer pending', async () => {
      const row = await aRow('acme-crm', { source: 'LLM', startedAt: '2026-12-01T10:00:00Z' });
      await raw.changeSummary.update({ where: { id: row.id }, data: { status: 'DONE' } });

      const parked = await parkAll();

      expect(parked).toEqual({ capReached: 0, waiting: 0 });
      expect(await raw.changeSummary.findUnique({ where: { id: row.id } })).toEqual(
        expect.objectContaining({ status: 'DONE', nextAttemptAt: row.nextAttemptAt }),
      );
    });

    it('does not end a row of a poll that started exactly at the limit', async () => {
      await aRow('acme-crm', { source: 'LLM', startedAt: '2026-12-01T12:00:00Z' });

      const parked = await parkAll('2026-12-01T12:00:00Z');

      expect(parked).toEqual({ capReached: 0, waiting: 1 });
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

    it('changes nothing once the row is no longer pending', async () => {
      const row = await aRow('acme-crm');
      await raw.changeSummary.update({ where: { id: row.id }, data: { status: 'DONE' } });

      const count = await repository.update({
        where: { id: row.id, status: 'PENDING', nextAttemptAt: row.nextAttemptAt },
        data: { status: 'UNAVAILABLE' },
      });

      expect(count).toBe(0);
      expect(await raw.changeSummary.findUnique({ where: { id: row.id } })).toEqual(
        expect.objectContaining({ status: 'DONE' }),
      );
    });

    it('changes nothing once the lease was renewed by another take', async () => {
      const row = await aRow('acme-crm');

      const count = await repository.update({
        where: { id: row.id, status: 'PENDING', nextAttemptAt: LEASE_UNTIL },
        data: { status: 'DONE', text: 'Late answer' },
      });

      expect(count).toBe(0);
      expect(await raw.changeSummary.findUnique({ where: { id: row.id } })).toEqual(row);
    });
  });
});
