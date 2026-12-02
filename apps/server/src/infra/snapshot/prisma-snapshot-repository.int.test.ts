import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import type { SnapshotFinish, SnapshotRecord } from '../../domain/snapshot/snapshot-repository.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaSnapshotRepository } from './prisma-snapshot-repository.js';

const at = (iso: string) => new Date(iso);
const STARTED = at('2026-12-01T09:00:00Z');

const listedAt = (
  fetchedAt: string,
  { changed = false, stateId = null }: { changed?: boolean; stateId?: number | null } = {},
): SnapshotFinish => ({
  status: 'POLLED',
  fetchedAt: at(fetchedAt),
  outcome: 'LISTED',
  failure: null,
  stateId,
  changed,
});

const notListedAt = (fetchedAt: string): SnapshotFinish => ({
  status: 'POLLED',
  fetchedAt: at(fetchedAt),
  outcome: 'NOT_LISTED',
  failure: null,
  stateId: null,
  changed: true,
});

const failedAt = (fetchedAt: string): SnapshotFinish => ({
  status: 'POLLED',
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
    await database.addDays(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await raw.competitor.createMany({ data: [{ id: 'acme-crm' }, { id: 'orbit-hr' }] });
  });

  /** A poll in progress, started at the given time. */
  const polling = async (competitorId: string, startedAt = STARTED) =>
    (await repository.create({ competitorId, startedAt }))!;

  /** A finished poll of a competitor, started at the given time. */
  const finished = async (competitorId: string, finish: SnapshotFinish, startedAt = STARTED) => {
    const poll = await polling(competitorId, startedAt);
    await repository.update({ where: { id: poll.id }, data: finish });
    return poll;
  };

  const softDeleted = async (id: bigint) => {
    await raw.snapshot.updateMany({ where: { id }, data: { deletedAt: new Date() } });
  };

  const ids = (polls: SnapshotRecord[]) => polls.map((poll) => poll.id);

  /** How many sessions are waiting for a row lock. */
  const waitingForALock = async () =>
    Number((await raw.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'`)[0]!.count);

  describe('create', () => {
    it('adds a poll in progress with no answer, started at the given time', async () => {
      const poll = await repository.create({ competitorId: 'acme-crm', startedAt: STARTED });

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
  });

  describe('create on any day', () => {
    it('Polls are stored on any day: a poll of each day that has a partition is stored and found', async () => {
      const early = await polling('acme-crm', at('2026-11-30T23:59:59Z'));
      const late = await polling('acme-crm', at('2026-12-03T00:00:00Z'));

      const found = await repository.find({ where: { competitorId: 'acme-crm' } });

      expect(ids(found)).toEqual([early.id, late.id]);
      expect(found.map((poll) => poll.createdAt)).toEqual([at('2026-11-30T23:59:59Z'), at('2026-12-03T00:00:00Z')]);
    });

    it('gives ids from one sequence whatever the day', async () => {
      const first = await polling('acme-crm', at('2026-12-03T00:00:00Z'));
      const second = await polling('acme-crm', at('2026-11-30T00:00:00Z'));

      expect(second.id > first.id).toBe(true);
    });

    it('Removed while due: stores nothing for a competitor that was removed', async () => {
      await raw.competitor.update({ where: { id: 'orbit-hr' }, data: { deletedAt: new Date() } });

      const poll = await repository.create({ competitorId: 'orbit-hr', startedAt: STARTED });

      expect(poll).toBeNull();
      expect(await raw.snapshot.count()).toBe(0);
    });

    it('Removed while due: stores nothing when the removal commits while the poll starts', async () => {
      let starting: Promise<SnapshotRecord | null> | undefined;

      await raw.$transaction(async (transaction) => {
        await transaction.competitor.update({ where: { id: 'orbit-hr' }, data: { deletedAt: new Date() } });
        starting = repository.create({ competitorId: 'orbit-hr', startedAt: STARTED });
        await vi.waitFor(async () => expect(await waitingForALock()).toBe(1));
      });

      expect(await starting).toBeNull();
      expect(await raw.snapshot.count()).toBe(0);
    });

    it('refuses a poll on a day that has no partition', async () => {
      await expect(repository.create({ competitorId: 'acme-crm', startedAt: at('2040-01-01T09:00:00Z') })).rejects.toThrow(
        /no partition of relation/,
      );
    });

    it('stores nothing for a competitor that never existed', async () => {
      expect(await repository.create({ competitorId: 'nobody', startedAt: STARTED })).toBeNull();
    });

    it('stores one poll per call for a tracked competitor, even for the same start', async () => {
      await polling('acme-crm');
      await polling('acme-crm');

      expect(await raw.snapshot.count()).toBe(2);
    });
  });

  describe('update', () => {
    it('finishes a poll in progress with its answer and counts it', async () => {
      const poll = await polling('acme-crm');

      const count = await repository.update({
        where: { id: poll.id, status: 'POLLING' },
        data: failedAt('2026-12-01T10:00:00Z'),
      });

      expect(count).toBe(1);
      expect(await repository.find({ where: { competitorId: 'acme-crm' } })).toEqual([
        expect.objectContaining({ status: 'POLLED', outcome: 'FAILED', failure: 'TIMEOUT', changed: false }),
      ]);
    });

    it('finishes a poll named by its id and its start, the day partition it lives in', async () => {
      const poll = await polling('acme-crm');

      const count = await repository.update({
        where: { id: poll.id, createdAt: STARTED, status: 'POLLING' },
        data: failedAt('2026-12-01T10:00:00Z'),
      });

      expect(count).toBe(1);
    });

    it('finishes nothing when the start named is not the poll\'s', async () => {
      const poll = await polling('acme-crm');

      const count = await repository.update({
        where: { id: poll.id, createdAt: at('2026-12-01T08:00:00Z'), status: 'POLLING' },
        data: failedAt('2026-12-01T10:00:00Z'),
      });

      expect(count).toBe(0);
    });

    it('stores the listing state, the fetch time and the change of a poll', async () => {
      const state = await raw.listingState.create({ data: { competitorId: 'acme-crm', hash: 'h1', raw: {} } });
      const poll = await polling('acme-crm');

      await repository.update({
        where: { id: poll.id, status: 'POLLING' },
        data: listedAt('2026-12-01T10:00:00Z', { changed: true, stateId: state.id }),
      });

      expect(await repository.find({ where: { competitorId: 'acme-crm' } })).toEqual([
        expect.objectContaining({
          status: 'POLLED',
          outcome: 'LISTED',
          stateId: state.id,
          fetchedAt: at('2026-12-01T10:00:00Z'),
          changed: true,
        }),
      ]);
    });

    it('changes nothing for a poll that does not exist', async () => {
      const count = await repository.update({
        where: { id: 987654n, status: 'POLLING' },
        data: failedAt('2026-12-01T10:00:00Z'),
      });

      expect(count).toBe(0);
    });

    it('leaves a poll that is no longer POLLING as it was', async () => {
      const poll = await finished('acme-crm', failedAt('2026-12-01T10:00:00Z'));

      const count = await repository.update({
        where: { id: poll.id, status: 'POLLING' },
        data: listedAt('2026-12-01T11:00:00Z', { changed: true }),
      });

      expect(count).toBe(0);
      expect(await repository.find({ where: { competitorId: 'acme-crm' } })).toEqual([
        expect.objectContaining({ outcome: 'FAILED', fetchedAt: at('2026-12-01T10:00:00Z') }),
      ]);
    });

    it('update refuses a state that was deleted', async () => {
      const state = await raw.listingState.create({ data: { competitorId: 'acme-crm', hash: 'h1', raw: {} } });
      await raw.$executeRaw`DELETE FROM listing_states WHERE id = ${state.id}`;
      const poll = await polling('acme-crm');

      const finish = repository.update({
        where: { id: poll.id, status: 'POLLING' },
        data: listedAt('2026-12-01T10:00:00Z', { changed: true, stateId: state.id }),
      });

      await expect(finish).rejects.toThrow(/snapshots_state_id_fkey/);
    });

    it('leaves a deleted poll as it was', async () => {
      const poll = await polling('acme-crm');
      await softDeleted(poll.id);

      const count = await repository.update({
        where: { id: poll.id, status: 'POLLING' },
        data: failedAt('2026-12-01T10:00:00Z'),
      });

      expect(count).toBe(0);
    });
  });

  describe('find', () => {
    it('finds the polls of the given id only', async () => {
      await polling('acme-crm');
      const second = await polling('acme-crm');

      expect(ids(await repository.find({ where: { id: second.id } }))).toEqual([second.id]);
    });

    it('finds the polls with an id below the given one', async () => {
      const first = await polling('acme-crm');
      const second = await polling('acme-crm');
      await polling('acme-crm');

      expect(ids(await repository.find({ where: { id: { lt: second.id } } }))).toEqual([first.id]);
    });

    it('finds the polls with an id from the given one on, itself included', async () => {
      await polling('acme-crm');
      const second = await polling('acme-crm');
      const third = await polling('acme-crm');

      expect(ids(await repository.find({ where: { id: { gte: second.id } } }))).toEqual([second.id, third.id]);
    });

    it('finds the polls of the given competitor only', async () => {
      const acme = await polling('acme-crm');
      await polling('orbit-hr');

      expect(ids(await repository.find({ where: { competitorId: 'acme-crm' } }))).toEqual([acme.id]);
    });

    it('finds the polls of the given status only', async () => {
      await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      const inProgress = await polling('acme-crm');

      expect(ids(await repository.find({ where: { status: 'POLLING' } }))).toEqual([inProgress.id]);
    });

    it('finds the polls of the given outcome only', async () => {
      await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      const notListed = await finished('acme-crm', notListedAt('2026-12-01T11:00:00Z'));
      await polling('acme-crm');

      expect(ids(await repository.find({ where: { outcome: 'NOT_LISTED' } }))).toEqual([notListed.id]);
    });

    it('finds the finished polls that have an outcome other than the given one', async () => {
      const listed = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      const notListed = await finished('acme-crm', notListedAt('2026-12-01T11:00:00Z'));
      await finished('acme-crm', failedAt('2026-12-01T12:00:00Z'));
      await polling('acme-crm');

      const found = await repository.find({ where: { status: 'POLLED', outcome: { not: 'FAILED' } } });

      expect(ids(found)).toEqual([listed.id, notListed.id]);
    });

    it('finds the changed polls only', async () => {
      await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      const changed = await finished('acme-crm', listedAt('2026-12-01T11:00:00Z', { changed: true }));

      expect(ids(await repository.find({ where: { changed: true } }))).toEqual([changed.id]);
    });

    it('finds the polls started before a time, and not one started exactly then', async () => {
      const old = await polling('acme-crm', at('2026-12-01T09:00:00Z'));
      await polling('acme-crm', at('2026-12-01T10:00:00Z'));

      const found = await repository.find({ where: { createdAt: { lt: at('2026-12-01T10:00:00Z') } } });

      expect(ids(found)).toEqual([old.id]);
    });

    it('finds the polls started after a time, and not one started exactly then', async () => {
      await polling('acme-crm', at('2026-12-01T09:00:00Z'));
      const recent = await polling('acme-crm', at('2026-12-01T10:30:00Z'));

      const found = await repository.find({ where: { createdAt: { gt: at('2026-12-01T09:00:00Z') } } });

      expect(ids(found)).toEqual([recent.id]);
    });

    it('finds the polls fetched before a time, and not one fetched exactly then', async () => {
      const first = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      await finished('acme-crm', listedAt('2026-12-01T11:00:00Z'));
      await polling('acme-crm');

      const found = await repository.find({ where: { fetchedAt: { lt: at('2026-12-01T11:00:00Z') } } });

      expect(ids(found)).toEqual([first.id]);
    });

    it('finds the polls that match every field of the filter', async () => {
      await finished('orbit-hr', listedAt('2026-12-01T10:00:00Z', { changed: true }));
      await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      const match = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z', { changed: true }));

      const found = await repository.find({ where: { competitorId: 'acme-crm', changed: true, status: 'POLLED' } });

      expect(ids(found)).toEqual([match.id]);
    });

    it('finds nothing when no poll matches', async () => {
      await polling('acme-crm');

      expect(await repository.find({ where: { competitorId: 'orbit-hr' } })).toEqual([]);
    });

    it('leaves out a deleted poll', async () => {
      const kept = await polling('acme-crm');
      const removed = await polling('acme-crm');
      await softDeleted(removed.id);

      expect(ids(await repository.find({ where: { competitorId: 'acme-crm' } }))).toEqual([kept.id]);
    });

    it('Expired polls are not listed: finds the polls started at or after a time only', async () => {
      await polling('acme-crm', at('2026-11-30T09:00:00Z'));
      const kept = await polling('acme-crm', at('2026-12-01T09:00:00Z'));

      const found = await repository.find({ where: { createdAt: { gte: at('2026-12-01T09:00:00Z') } } });

      expect(ids(found)).toEqual([kept.id]);
    });

    describe('order and limit', () => {
      it('orders by id ascending when no order is given', async () => {
        const first = await polling('acme-crm');
        const second = await polling('orbit-hr');

        expect(ids(await repository.find({ where: {} }))).toEqual([first.id, second.id]);
      });

      it('orders by id descending', async () => {
        const first = await polling('acme-crm');
        const second = await polling('acme-crm');

        const found = await repository.find({ where: {}, order: { by: 'id', direction: 'desc' } });

        expect(ids(found)).toEqual([second.id, first.id]);
      });

      it('orders by fetch time descending', async () => {
        const first = await finished('acme-crm', listedAt('2026-12-01T12:00:00Z'));
        const second = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));

        const found = await repository.find({ where: {}, order: { by: 'fetchedAt', direction: 'desc' } });

        expect(ids(found)).toEqual([first.id, second.id]);
      });

      it('orders by fetch time ascending', async () => {
        const first = await finished('acme-crm', listedAt('2026-12-01T12:00:00Z'));
        const second = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));

        const found = await repository.find({ where: {}, order: { by: 'fetchedAt', direction: 'asc' } });

        expect(ids(found)).toEqual([second.id, first.id]);
      });

      it('orders polls fetched at the same time by id in the same direction, descending', async () => {
        const first = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
        const second = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));

        const found = await repository.find({ where: {}, order: { by: 'fetchedAt', direction: 'desc' } });

        expect(ids(found)).toEqual([second.id, first.id]);
      });

      it('orders polls fetched at the same time by id in the same direction, ascending', async () => {
        const first = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
        const second = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));

        const found = await repository.find({ where: {}, order: { by: 'fetchedAt', direction: 'asc' } });

        expect(ids(found)).toEqual([first.id, second.id]);
      });

      it('orders by start time descending', async () => {
        const early = await polling('acme-crm', at('2026-12-01T09:00:00Z'));
        const late = await polling('orbit-hr', at('2026-12-01T09:15:00Z'));

        const found = await repository.find({ where: {}, order: { by: 'createdAt', direction: 'desc' } });

        expect(ids(found)).toEqual([late.id, early.id]);
      });

      it('answers only the first polls up to the limit', async () => {
        await polling('acme-crm');
        const newest = await polling('acme-crm');

        const found = await repository.find({ where: {}, order: { by: 'id', direction: 'desc' }, limit: 1 });

        expect(ids(found)).toEqual([newest.id]);
      });
    });
  });

  describe('newest per competitor', () => {
    const newest = (competitorIds: string[], status?: SnapshotRecord['status']) =>
      repository.find({
        where: { competitorId: { in: competitorIds }, ...(status && { status }) },
        newestPerCompetitor: true,
        limit: 1,
      });

    it('finds the newest poll of each given competitor, with every field', async () => {
      await finished('acme-crm', failedAt('2026-12-01T10:00:00Z'));
      const acme = await finished('acme-crm', notListedAt('2026-12-01T10:15:00Z'));
      const orbit = await polling('orbit-hr', at('2026-12-01T10:20:00Z'));

      const polls = await newest(['acme-crm', 'orbit-hr']);

      expect(polls).toHaveLength(2);
      expect(polls).toEqual(
        expect.arrayContaining([
          {
            id: acme.id,
            competitorId: 'acme-crm',
            status: 'POLLED',
            createdAt: STARTED,
            fetchedAt: at('2026-12-01T10:15:00Z'),
            outcome: 'NOT_LISTED',
            failure: null,
            stateId: null,
            changed: true,
          },
          orbit,
        ]),
      );
    });

    it('reads a listed poll with its state and a failed poll with its reason whole', async () => {
      const state = await raw.listingState.create({ data: { competitorId: 'orbit-hr', hash: 'h1', raw: {} } });
      const listed = await finished('orbit-hr', listedAt('2026-12-01T10:15:00Z', { changed: true, stateId: state.id }));
      const failed = await finished('acme-crm', failedAt('2026-12-01T10:15:00Z'));

      expect(await newest(['acme-crm', 'orbit-hr'])).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: listed.id, outcome: 'LISTED', stateId: state.id, failure: null }),
          expect.objectContaining({ id: failed.id, outcome: 'FAILED', stateId: null, failure: 'TIMEOUT' }),
        ]),
      );
    });

    it('finds the newest poll by its start, the day partitions key, even when an earlier start has a higher id', async () => {
      const later = await finished('acme-crm', failedAt('2026-12-01T10:15:00Z'), at('2026-12-01T10:14:00Z'));
      await finished('acme-crm', failedAt('2026-12-01T10:05:00Z'), at('2026-12-01T10:04:00Z'));

      expect(ids(await newest(['acme-crm']))).toEqual([later.id]);
    });

    it('finds the newest poll of the given status, passing over a newer one of another', async () => {
      const done = await finished('acme-crm', failedAt('2026-12-01T10:00:00Z'));
      await polling('acme-crm');

      expect(ids(await newest(['acme-crm'], 'POLLED'))).toEqual([done.id]);
    });

    it('finds the newest changed polls of each competitor, up to the limit', async () => {
      await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'));
      await finished('acme-crm', failedAt('2026-12-01T10:05:00Z'));
      await finished('acme-crm', notListedAt('2026-12-01T10:15:00Z'));
      const second = await finished('acme-crm', notListedAt('2026-12-01T10:30:00Z'));
      const third = await finished('acme-crm', notListedAt('2026-12-01T10:45:00Z'));
      await finished('acme-crm', listedAt('2026-12-01T11:00:00Z'));

      const changed = await repository.find({
        where: { competitorId: { in: ['acme-crm'] }, status: 'POLLED', changed: true },
        newestPerCompetitor: true,
        limit: 2,
      });

      expect(ids(changed)).toEqual([third.id, second.id]);
    });

    it('finds the oldest poll that is not failed', async () => {
      await finished('acme-crm', failedAt('2026-12-01T10:00:00Z'));
      const oldestListed = await finished('acme-crm', listedAt('2026-12-01T10:15:00Z'));
      await finished('acme-crm', notListedAt('2026-12-01T10:30:00Z'));

      const oldest = await repository.find({
        where: { competitorId: { in: ['acme-crm'] }, outcome: { not: 'FAILED' } },
        newestPerCompetitor: true,
        limit: 1,
        direction: 'asc',
      });

      expect(ids(oldest)).toEqual([oldestListed.id]);
    });

    it('limits the changed polls of each competitor on its own and leaves out a deleted one', async () => {
      await finished('acme-crm', notListedAt('2026-12-01T10:00:00Z'));
      const acmeSecond = await finished('acme-crm', notListedAt('2026-12-01T10:15:00Z'));
      const acmeThird = await finished('acme-crm', notListedAt('2026-12-01T10:30:00Z'));
      const acmeDeleted = await finished('acme-crm', notListedAt('2026-12-01T10:45:00Z'));
      await softDeleted(acmeDeleted.id);
      await finished('orbit-hr', notListedAt('2026-12-01T10:05:00Z'));
      const orbitSecond = await finished('orbit-hr', notListedAt('2026-12-01T10:20:00Z'));
      const orbitThird = await finished('orbit-hr', notListedAt('2026-12-01T10:35:00Z'));

      const changed = await repository.find({
        where: { competitorId: { in: ['acme-crm', 'orbit-hr'] }, status: 'POLLED', changed: true },
        newestPerCompetitor: true,
        limit: 2,
      });

      expect(ids(changed)).toHaveLength(4);
      expect(ids(changed)).toEqual(
        expect.arrayContaining([acmeThird.id, acmeSecond.id, orbitThird.id, orbitSecond.id]),
      );
    });

    it('finds the polls older than each anchor on its own, even for two anchors of one competitor', async () => {
      const first = await finished('acme-crm', notListedAt('2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', notListedAt('2026-12-01T10:15:00Z'));
      const third = await finished('acme-crm', notListedAt('2026-12-01T10:30:00Z'));
      const orbitFirst = await finished('orbit-hr', notListedAt('2026-12-01T10:05:00Z'));
      const orbitSecond = await finished('orbit-hr', notListedAt('2026-12-01T10:20:00Z'));

      const older = await repository.find({
        where: {
          anchors: [
            { competitorId: 'acme-crm', idLt: second.id },
            { competitorId: 'acme-crm', idLt: third.id },
            { competitorId: 'orbit-hr', idLt: orbitSecond.id },
          ],
          status: 'POLLED',
          changed: true,
        },
        newestPerCompetitor: true,
        limit: 1,
      });

      expect(ids(older)).toHaveLength(3);
      expect(ids(older)).toEqual(expect.arrayContaining([first.id, second.id, orbitFirst.id]));
    });

    it('leaves out a competitor with no poll and a competitor not given', async () => {
      await finished('orbit-hr', failedAt('2026-12-01T10:00:00Z'));

      expect(await newest(['acme-crm'])).toEqual([]);
      expect(await newest([])).toEqual([]);
    });

    it('passes over a deleted poll', async () => {
      const kept = await finished('acme-crm', failedAt('2026-12-01T10:00:00Z'));
      const deleted = await finished('acme-crm', failedAt('2026-12-01T10:15:00Z'));
      await softDeleted(deleted.id);

      expect(ids(await newest(['acme-crm']))).toEqual([kept.id]);
    });
  });

  describe('newest per competitor within the kept days', () => {
    const since = at('2026-12-01T00:00:00Z');

    it('Since starts at the oldest kept poll: the oldest poll that is not failed starts at the bound', async () => {
      await finished('acme-crm', notListedAt('2026-11-30T10:00:00Z'), at('2026-11-30T09:00:00Z'));
      const oldestKept = await finished('acme-crm', listedAt('2026-12-01T10:00:00Z'), at('2026-12-01T09:00:00Z'));
      await finished('acme-crm', listedAt('2026-12-02T10:00:00Z'), at('2026-12-02T09:00:00Z'));

      const oldest = await repository.find({
        where: { competitorId: { in: ['acme-crm'] }, outcome: { not: 'FAILED' }, createdAt: { gte: since } },
        newestPerCompetitor: true,
        limit: 1,
        direction: 'asc',
      });

      expect(ids(oldest)).toEqual([oldestKept.id]);
    });

    it('Price history starts at the oldest kept poll: changed polls older than the bound are not read', async () => {
      await finished('acme-crm', notListedAt('2026-11-30T10:00:00Z'), at('2026-11-30T09:00:00Z'));
      const kept = await finished('acme-crm', notListedAt('2026-12-01T10:00:00Z'), at('2026-12-01T09:00:00Z'));

      const changed = await repository.find({
        where: { competitorId: { in: ['acme-crm'] }, status: 'POLLED', changed: true, createdAt: { gte: since } },
        newestPerCompetitor: true,
        limit: 5,
      });

      expect(ids(changed)).toEqual([kept.id]);
    });

    it('Previous across a long gap: reads the poll older than an anchor over many days of failures', async () => {
      const listed = await finished('acme-crm', listedAt('2026-11-30T10:00:00Z'), at('2026-11-30T09:00:00Z'));
      await finished('acme-crm', failedAt('2026-12-01T10:00:00Z'), at('2026-12-01T09:00:00Z'));
      await finished('acme-crm', failedAt('2026-12-02T10:00:00Z'), at('2026-12-02T09:00:00Z'));
      const anchor = await finished('acme-crm', listedAt('2026-12-03T10:00:00Z', { changed: true }), at('2026-12-03T09:00:00Z'));

      const previous = await repository.find({
        where: {
          anchors: [{ competitorId: 'acme-crm', idLt: anchor.id }],
          outcome: { not: 'FAILED' },
          createdAt: { gte: at('2026-11-30T00:00:00Z') },
        },
        newestPerCompetitor: true,
        limit: 1,
      });

      expect(ids(previous)).toEqual([listed.id]);
    });
  });

  describe('count', () => {
    it('counts the polls that match the filter', async () => {
      await finished('acme-crm', notListedAt('2026-12-01T10:00:00Z'));
      const from = await finished('acme-crm', notListedAt('2026-12-01T11:00:00Z'));
      await finished('acme-crm', failedAt('2026-12-01T12:00:00Z'));
      await finished('acme-crm', notListedAt('2026-12-01T13:00:00Z'));
      await finished('acme-crm', listedAt('2026-12-01T14:00:00Z'));
      await finished('orbit-hr', notListedAt('2026-12-01T15:00:00Z'));

      const count = await repository.count({
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: 'NOT_LISTED', id: { gte: from.id } },
      });

      expect(count).toBe(2);
    });

    it('counts nothing when no poll matches', async () => {
      expect(await repository.count({ where: { competitorId: 'acme-crm' } })).toBe(0);
    });

    it('leaves out a deleted poll', async () => {
      await polling('acme-crm');
      const removed = await polling('acme-crm');
      await softDeleted(removed.id);

      expect(await repository.count({ where: { competitorId: 'acme-crm' } })).toBe(1);
    });
  });
});
