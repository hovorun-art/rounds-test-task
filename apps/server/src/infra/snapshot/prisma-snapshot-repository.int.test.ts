import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import type { FinishSnapshotRepositoryRequest } from '../../domain/snapshot/snapshot-repository.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaSnapshotRepository } from './prisma-snapshot-repository.js';

const at = (iso: string) => new Date(iso);
const STARTED = at('2026-12-01T09:00:00Z');

const listedAt = (
  id: bigint,
  fetchedAt: string,
  { changed = false, stateId = null }: { changed?: boolean; stateId?: number | null } = {},
): FinishSnapshotRepositoryRequest => ({
  id,
  fetchedAt: at(fetchedAt),
  outcome: 'LISTED',
  failure: null,
  stateId,
  changed,
});

const notListedAt = (id: bigint, fetchedAt: string): FinishSnapshotRepositoryRequest => ({
  id,
  fetchedAt: at(fetchedAt),
  outcome: 'NOT_LISTED',
  failure: null,
  stateId: null,
  changed: true,
});

const failedAt = (id: bigint, fetchedAt: string): FinishSnapshotRepositoryRequest => ({
  id,
  fetchedAt: at(fetchedAt),
  outcome: 'FAILED',
  failure: 'TIMEOUT',
  stateId: null,
  changed: false,
});

describe('PrismaSnapshotRepository', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let repository: PrismaSnapshotRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    repository = new PrismaSnapshotRepository({ prisma: raw.$extends(softDelete) as unknown as PrismaClient });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await raw.competitor.createMany({ data: [{ id: 'acme-crm' }, { id: 'orbit-hr' }] });
  });

  /** A finished poll of a competitor. */
  const finished = async (competitorId: string, finish: (id: bigint) => FinishSnapshotRepositoryRequest) => {
    const poll = await repository.add({ competitorId, startedAt: STARTED });
    await repository.finish(finish(poll.id));
    return poll;
  };

  const softDeleted = async (id: bigint) => {
    await raw.snapshot.update({ where: { id }, data: { deletedAt: new Date() } });
  };

  describe('a poll is added POLLING and finished only while still POLLING', () => {
    it('adds a poll in progress with no answer, started at the given time', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      expect(poll).toEqual({
        id: expect.any(BigInt),
        competitorId: 'acme-crm',
        status: 'POLLING',
        createdAt: STARTED,
        fetchedAt: null,
        outcome: null,
        failure: null,
        stateId: null,
        changed: null,
      });
    });

    it('finishes a poll in progress with its answer', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      const done = await repository.finish(failedAt(poll.id, '2026-12-01T10:00:00Z'));

      expect(done).toBe(true);
      expect(await repository.list({ competitorId: 'acme-crm' })).toEqual([
        expect.objectContaining({ status: 'POLLED', outcome: 'FAILED', failure: 'TIMEOUT', changed: false }),
      ]);
    });

    it('stores the listing state, the fetch time and the change of a poll', async () => {
      const state = await raw.listingState.create({ data: { competitorId: 'acme-crm', hash: 'h1', raw: {} } });
      const poll = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      await repository.finish(listedAt(poll.id, '2026-12-01T10:00:00Z', { changed: true, stateId: state.id }));

      expect(await repository.list({ competitorId: 'acme-crm' })).toEqual([
        expect.objectContaining({
          status: 'POLLED',
          outcome: 'LISTED',
          stateId: state.id,
          fetchedAt: at('2026-12-01T10:00:00Z'),
          changed: true,
        }),
      ]);
    });

    it('answers false for a poll that does not exist', async () => {
      expect(await repository.finish(failedAt(987654n, '2026-12-01T10:00:00Z'))).toBe(false);
    });

    it('leaves a poll that is no longer POLLING as it was', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });
      await repository.finish(failedAt(poll.id, '2026-12-01T10:00:00Z'));

      const done = await repository.finish(listedAt(poll.id, '2026-12-01T11:00:00Z', { changed: true }));

      expect(done).toBe(false);
      expect(await repository.list({ competitorId: 'acme-crm' })).toEqual([
        expect.objectContaining({ outcome: 'FAILED', fetchedAt: at('2026-12-01T10:00:00Z') }),
      ]);
    });
  });

  it('answers the latest poll start per competitor', async () => {
    await repository.add({ competitorId: 'acme-crm', startedAt: at('2026-12-01T09:00:00Z') });
    await repository.add({ competitorId: 'acme-crm', startedAt: at('2026-12-01T09:15:00Z') });
    await repository.add({ competitorId: 'orbit-hr', startedAt: at('2026-12-01T09:05:00Z') });

    const starts = await repository.findLatestStarts();

    expect(starts).toEqual(
      expect.arrayContaining([
        { competitorId: 'acme-crm', startedAt: at('2026-12-01T09:15:00Z') },
        { competitorId: 'orbit-hr', startedAt: at('2026-12-01T09:05:00Z') },
      ]),
    );
    expect(starts).toHaveLength(2);
  });

  it('leaves out a deleted poll from the latest poll start', async () => {
    await repository.add({ competitorId: 'acme-crm', startedAt: at('2026-12-01T09:00:00Z') });
    const removed = await repository.add({ competitorId: 'acme-crm', startedAt: at('2026-12-01T09:15:00Z') });
    await softDeleted(removed.id);

    expect(await repository.findLatestStarts()).toEqual([
      { competitorId: 'acme-crm', startedAt: at('2026-12-01T09:00:00Z') },
    ]);
  });

  it('answers no poll start when there are no polls', async () => {
    expect(await repository.findLatestStarts()).toEqual([]);
  });

  describe('the POLLING polls', () => {
    it('finds the POLLING polls started before a time', async () => {
      const old = await repository.add({ competitorId: 'acme-crm', startedAt: at('2026-12-01T09:00:00Z') });
      await repository.add({ competitorId: 'orbit-hr', startedAt: at('2026-12-01T10:30:00Z') });
      await finished('orbit-hr', (id) => failedAt(id, '2026-12-01T08:00:00Z'));

      const stuck = await repository.findPolling({ startedBefore: at('2026-12-01T10:00:00Z') });

      expect(stuck.map((poll) => poll.id)).toEqual([old.id]);
    });

    it('finds every POLLING poll when no time is given', async () => {
      const first = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });
      const second = await repository.add({ competitorId: 'orbit-hr', startedAt: STARTED });
      await finished('orbit-hr', (id) => failedAt(id, '2026-12-01T08:00:00Z'));

      const polling = await repository.findPolling({});

      expect(polling.map((poll) => poll.id)).toEqual([first.id, second.id]);
    });

    it('leaves out a poll started exactly at the given time', async () => {
      await repository.add({ competitorId: 'acme-crm', startedAt: at('2026-12-01T10:00:00Z') });

      expect(await repository.findPolling({ startedBefore: at('2026-12-01T10:00:00Z') })).toEqual([]);
    });

    it('leaves out a deleted poll', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });
      await softDeleted(poll.id);

      expect(await repository.findPolling({})).toEqual([]);
    });
  });

  describe('a page of finished polls newest first, before a time, changed only', () => {
    it('lists finished polls newest first and leaves out one in progress', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', (id) => failedAt(id, '2026-12-01T11:00:00Z'));
      await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });
      await finished('orbit-hr', (id) => listedAt(id, '2026-12-01T12:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm' });

      expect(page.map((poll) => poll.id)).toEqual([second.id, first.id]);
    });

    it('lists polls finished before a time', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm', before: at('2026-12-01T11:00:00Z') });

      expect(page.map((poll) => poll.id)).toEqual([first.id]);
    });

    it('lists up to a limit', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const newest = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm', limit: 1 });

      expect(page.map((poll) => poll.id)).toEqual([newest.id]);
    });

    it('lists only the changed polls', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const changed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z', { changed: true }));

      const page = await repository.list({ competitorId: 'acme-crm', changed: true });

      expect(page.map((poll) => poll.id)).toEqual([changed.id]);
    });

    it('lists polls fetched at the same time by id, newest first', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm' });

      expect(page.map((poll) => poll.id)).toEqual([second.id, first.id]);
    });

    it('lists polls fetched at the same time by id, oldest first', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm', order: 'OLDEST' });

      expect(page.map((poll) => poll.id)).toEqual([first.id, second.id]);
    });

    it('leaves out a deleted poll', async () => {
      const kept = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const removed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));
      await softDeleted(removed.id);

      const page = await repository.list({ competitorId: 'acme-crm' });

      expect(page.map((poll) => poll.id)).toEqual([kept.id]);
    });

    it('lists the oldest first when asked', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm', order: 'OLDEST' });

      expect(page.map((poll) => poll.id)).toEqual([first.id, second.id]);
    });
  });

  describe('the last finished poll that is not FAILED before a poll', () => {
    it('skips failed polls and polls in progress', async () => {
      const listed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      await finished('acme-crm', (id) => failedAt(id, '2026-12-01T11:00:00Z'));
      const current = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      const previous = await repository.findPrevious({ competitorId: 'acme-crm', beforeId: current.id });

      expect(previous?.id).toBe(listed.id);
    });

    it('leaves out the polls after the named one', async () => {
      const earlier = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const current = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T12:00:00Z'));

      const previous = await repository.findPrevious({ competitorId: 'acme-crm', beforeId: current.id });

      expect(previous?.id).toBe(earlier.id);
    });

    it('answers the newest such poll when no poll is named', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const newest = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const previous = await repository.findPrevious({ competitorId: 'acme-crm' });

      expect(previous?.id).toBe(newest.id);
    });

    it('answers a not-listed poll as the previous one', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const notListed = await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T11:00:00Z'));
      const current = await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      const previous = await repository.findPrevious({ competitorId: 'acme-crm', beforeId: current.id });

      expect(previous?.id).toBe(notListed.id);
    });

    it('answers null when the competitor has no poll', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));

      expect(await repository.findPrevious({ competitorId: 'orbit-hr' })).toBeNull();
    });

    it('answers null when the competitor has only failed polls', async () => {
      await finished('acme-crm', (id) => failedAt(id, '2026-12-01T10:00:00Z'));

      expect(await repository.findPrevious({ competitorId: 'acme-crm' })).toBeNull();
    });

    it('answers null when the competitor has only a poll in progress', async () => {
      await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      expect(await repository.findPrevious({ competitorId: 'acme-crm' })).toBeNull();
    });

    it('skips a deleted poll', async () => {
      const kept = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const removed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));
      await softDeleted(removed.id);

      const previous = await repository.findPrevious({ competitorId: 'acme-crm' });

      expect(previous?.id).toBe(kept.id);
    });
  });

  describe('the first finished poll that is not FAILED', () => {
    it('skips failed polls', async () => {
      await finished('acme-crm', (id) => failedAt(id, '2026-12-01T09:00:00Z'));
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const found = await repository.findFirst({ competitorId: 'acme-crm' });

      expect(found?.id).toBe(first.id);
    });

    it('answers a not-listed poll as the first one', async () => {
      const notListed = await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T10:00:00Z'));
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const found = await repository.findFirst({ competitorId: 'acme-crm' });

      expect(found?.id).toBe(notListed.id);
    });

    it('answers null when the competitor has no poll', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));

      expect(await repository.findFirst({ competitorId: 'orbit-hr' })).toBeNull();
    });

    it('answers null when the competitor has only failed polls', async () => {
      await finished('acme-crm', (id) => failedAt(id, '2026-12-01T10:00:00Z'));

      expect(await repository.findFirst({ competitorId: 'acme-crm' })).toBeNull();
    });

    it('answers null when the competitor has only a poll in progress', async () => {
      await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      expect(await repository.findFirst({ competitorId: 'acme-crm' })).toBeNull();
    });

    it('skips a deleted poll', async () => {
      const removed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const kept = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));
      await softDeleted(removed.id);

      const found = await repository.findFirst({ competitorId: 'acme-crm' });

      expect(found?.id).toBe(kept.id);
    });
  });

  describe('the newest finished poll of each competitor', () => {
    it('includes failed polls and leaves out polls in progress', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const acme = await finished('acme-crm', (id) => failedAt(id, '2026-12-01T11:00:00Z'));
      await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });
      const orbit = await finished('orbit-hr', (id) => listedAt(id, '2026-12-01T12:00:00Z'));

      const last = await repository.findLast({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(last).toHaveLength(2);
      expect(last).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: acme.id, competitorId: 'acme-crm' }),
          expect.objectContaining({ id: orbit.id, competitorId: 'orbit-hr' }),
        ]),
      );
    });

    it('leaves out a competitor that has no finished poll', async () => {
      const acme = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      await repository.add({ competitorId: 'orbit-hr', startedAt: STARTED });

      const last = await repository.findLast({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(last).toEqual([expect.objectContaining({ id: acme.id })]);
    });

    it('leaves out competitors not asked for', async () => {
      const acme = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      await finished('orbit-hr', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      const last = await repository.findLast({ competitorIds: ['acme-crm'] });

      expect(last).toEqual([expect.objectContaining({ id: acme.id })]);
    });

    it('answers nothing for no competitors', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));

      expect(await repository.findLast({ competitorIds: [] })).toEqual([]);
    });

    it('skips a deleted poll', async () => {
      const kept = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const removed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));
      await softDeleted(removed.id);

      const last = await repository.findLast({ competitorIds: ['acme-crm'] });

      expect(last).toEqual([expect.objectContaining({ id: kept.id })]);
    });
  });

  describe('countNotListed', () => {
    it('counts the finished not-listed polls from the given poll on, itself included', async () => {
      await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T10:00:00Z'));
      const from = await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T11:00:00Z'));
      await finished('acme-crm', (id) => failedAt(id, '2026-12-01T12:00:00Z'));
      await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T13:00:00Z'));
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T14:00:00Z'));
      await finished('orbit-hr', (id) => notListedAt(id, '2026-12-01T15:00:00Z'));

      expect(await repository.countNotListed({ competitorId: 'acme-crm', fromId: from.id })).toBe(2);
    });

    it('skips a deleted poll and a poll in progress', async () => {
      const from = await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T10:00:00Z'));
      const removed = await finished('acme-crm', (id) => notListedAt(id, '2026-12-01T11:00:00Z'));
      await softDeleted(removed.id);
      await repository.add({ competitorId: 'acme-crm', startedAt: STARTED });

      expect(await repository.countNotListed({ competitorId: 'acme-crm', fromId: from.id })).toBe(1);
    });
  });
});
