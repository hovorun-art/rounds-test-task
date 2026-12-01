import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import type { FinishSnapshotRepositoryRequest } from '../../domain/snapshot/snapshot-repository.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaSnapshotRepository } from './prisma-snapshot-repository.js';

const at = (iso: string) => new Date(iso);

const listedAt = (id: bigint, fetchedAt: string, changed = false): FinishSnapshotRepositoryRequest => ({
  id,
  fetchedAt: at(fetchedAt),
  outcome: 'LISTED',
  failure: null,
  stateId: null,
  changed,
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
    const poll = await repository.add({ competitorId });
    await repository.finish(finish(poll.id));
    return poll;
  };

  describe('a poll is added POLLING and finished only while still POLLING', () => {
    it('adds a poll in progress with no answer', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm' });

      expect(poll).toEqual({
        id: expect.any(BigInt),
        competitorId: 'acme-crm',
        status: 'POLLING',
        createdAt: expect.any(Date),
        fetchedAt: null,
        outcome: null,
        failure: null,
        stateId: null,
        changed: null,
      });
    });

    it('finishes a poll in progress with its answer', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm' });

      const done = await repository.finish(failedAt(poll.id, '2026-12-01T10:00:00Z'));

      expect(done).toBe(true);
      expect(await repository.list({ competitorId: 'acme-crm' })).toEqual([
        expect.objectContaining({ status: 'POLLED', outcome: 'FAILED', failure: 'TIMEOUT', changed: false }),
      ]);
    });

    it('leaves a poll that is no longer POLLING as it was', async () => {
      const poll = await repository.add({ competitorId: 'acme-crm' });
      await repository.finish(failedAt(poll.id, '2026-12-01T10:00:00Z'));

      const done = await repository.finish(listedAt(poll.id, '2026-12-01T11:00:00Z', true));

      expect(done).toBe(false);
      expect(await repository.list({ competitorId: 'acme-crm' })).toEqual([
        expect.objectContaining({ outcome: 'FAILED', fetchedAt: at('2026-12-01T10:00:00Z') }),
      ]);
    });
  });

  it('answers the latest poll start per competitor', async () => {
    await repository.add({ competitorId: 'acme-crm' });
    const newest = await repository.add({ competitorId: 'acme-crm' });
    const other = await repository.add({ competitorId: 'orbit-hr' });

    const starts = await repository.findLatestStarts();

    expect(starts).toEqual(
      expect.arrayContaining([
        { competitorId: 'acme-crm', startedAt: newest.createdAt },
        { competitorId: 'orbit-hr', startedAt: other.createdAt },
      ]),
    );
    expect(starts).toHaveLength(2);
  });

  it('finds the POLLING polls started before a time', async () => {
    const old = await repository.add({ competitorId: 'acme-crm' });
    await raw.snapshot.update({ where: { id: old.id }, data: { createdAt: at('2026-12-01T09:00:00Z') } });
    await repository.add({ competitorId: 'orbit-hr' });
    await finished('orbit-hr', (id) => failedAt(id, '2026-12-01T08:00:00Z'));

    const stuck = await repository.findPolling({ startedBefore: at('2026-12-01T10:00:00Z') });
    const everyPolling = await repository.findPolling({});

    expect(stuck.map((poll) => poll.id)).toEqual([old.id]);
    expect(everyPolling).toHaveLength(2);
  });

  describe('a page of finished polls newest first, before a time, changed only', () => {
    it('lists finished polls newest first and leaves out one in progress', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', (id) => failedAt(id, '2026-12-01T11:00:00Z'));
      await repository.add({ competitorId: 'acme-crm' });
      await finished('orbit-hr', (id) => listedAt(id, '2026-12-01T12:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm' });

      expect(page.map((poll) => poll.id)).toEqual([second.id, first.id]);
    });

    it('lists only the polls finished before a time, up to a limit', async () => {
      const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const second = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T12:00:00Z'));

      const page = await repository.list({ competitorId: 'acme-crm', before: at('2026-12-01T12:00:00Z'), limit: 1 });
      const rest = await repository.list({ competitorId: 'acme-crm', before: at('2026-12-01T11:00:00Z') });

      expect(page.map((poll) => poll.id)).toEqual([second.id]);
      expect(rest.map((poll) => poll.id)).toEqual([first.id]);
    });

    it('lists only the changed polls', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const changed = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z', true));

      const page = await repository.list({ competitorId: 'acme-crm', changed: true });

      expect(page.map((poll) => poll.id)).toEqual([changed.id]);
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
      const current = await repository.add({ competitorId: 'acme-crm' });

      const previous = await repository.findPrevious({ competitorId: 'acme-crm', beforeId: current.id });

      expect(previous?.id).toBe(listed.id);
    });

    it('answers the newest such poll when no poll is named, and null when there is none', async () => {
      await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
      const newest = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

      expect((await repository.findPrevious({ competitorId: 'acme-crm' }))?.id).toBe(newest.id);
      expect(await repository.findPrevious({ competitorId: 'orbit-hr' })).toBeNull();
    });
  });

  it('answers the first finished poll that is not FAILED', async () => {
    await finished('acme-crm', (id) => failedAt(id, '2026-12-01T09:00:00Z'));
    const first = await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
    await finished('acme-crm', (id) => listedAt(id, '2026-12-01T11:00:00Z'));

    const found = await repository.findFirst({ competitorId: 'acme-crm' });

    expect(found?.id).toBe(first.id);
  });

  it('answers the newest finished poll of each competitor, failed ones included', async () => {
    await finished('acme-crm', (id) => listedAt(id, '2026-12-01T10:00:00Z'));
    const acme = await finished('acme-crm', (id) => failedAt(id, '2026-12-01T11:00:00Z'));
    await repository.add({ competitorId: 'acme-crm' });
    const orbit = await finished('orbit-hr', (id) => listedAt(id, '2026-12-01T12:00:00Z'));

    const last = await repository.findLast({ competitorIds: ['acme-crm', 'orbit-hr'] });

    expect(last.map((poll) => poll.id).sort()).toEqual([acme.id, orbit.id].sort());
  });
});
