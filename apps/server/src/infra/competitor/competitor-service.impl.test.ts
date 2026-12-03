import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorAlreadyTrackedError, CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { PollingSchedule } from '../../domain/polling/polling-schedule.js';
import type { SnapshotService } from '../../domain/snapshot/snapshot-service.js';
import { CompetitorServiceImpl } from './competitor-service.impl.js';

const FIRST_ADDED = new Date('2026-12-01T10:00:00.000Z');

describe('CompetitorServiceImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  const snapshots = mockDeep<SnapshotService>();
  const schedule = mockDeep<PollingSchedule>();
  let service: CompetitorServiceImpl;

  beforeEach(() => {
    mockReset(competitors);
    mockReset(snapshots);
    mockReset(schedule);
    service = new CompetitorServiceImpl({ competitors, snapshots, schedule });
  });

  it('adds a new id', async () => {
    competitors.create.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });
    snapshots.lastPolls.mockResolvedValueOnce([]);
    snapshots.lastChanges.mockResolvedValueOnce([]);

    const added = await service.add({ id: 'acme-crm' });

    expect(added).toEqual({ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll: null, lastChange: null });
    expect(competitors.create).toHaveBeenCalledWith({ id: 'acme-crm' });
    expect(competitors.update).not.toHaveBeenCalled();
  });

  it('adds a removed id with the last poll of its history', async () => {
    competitors.create.mockResolvedValueOnce(null);
    competitors.update.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });
    const lastPoll = { fetchedAt: '2026-12-01T12:00:00.000Z', outcome: 'NOT_LISTED', failure: null } as const;
    snapshots.lastPolls.mockResolvedValueOnce([{ competitorId: 'acme-crm', lastPoll }]);
    snapshots.lastChanges.mockResolvedValueOnce([]);

    const added = await service.add({ id: 'acme-crm' });

    expect(snapshots.lastPolls).toHaveBeenCalledWith({ competitorIds: ['acme-crm'] });
    expect(added.lastPoll).toEqual(lastPoll);
  });

  it('brings back a removed id with the createdAt of its first add', async () => {
    competitors.create.mockResolvedValueOnce(null);
    competitors.update.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });
    snapshots.lastPolls.mockResolvedValueOnce([]);
    snapshots.lastChanges.mockResolvedValueOnce([]);

    const added = await service.add({ id: 'acme-crm' });

    expect(added).toEqual({ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll: null, lastChange: null });
    expect(competitors.update).toHaveBeenCalledWith({
      where: { id: 'acme-crm', deleted: true },
      data: { deletedAt: null },
    });
  });

  it('brings back a removed id with its last change', async () => {
    competitors.create.mockResolvedValueOnce(null);
    competitors.update.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });
    const lastChange = {
      fetchedAt: '2026-12-01T12:00:00.000Z',
      summary: 'The tagline now promises faster setup.',
      summarySource: 'LLM',
      summaryStatus: 'DONE',
      changes: null,
    } as const;
    snapshots.lastPolls.mockResolvedValueOnce([]);
    snapshots.lastChanges.mockResolvedValueOnce([{ competitorId: 'acme-crm', lastChange }]);

    const added = await service.add({ id: 'acme-crm' });

    expect(snapshots.lastChanges).toHaveBeenCalledWith({ competitorIds: ['acme-crm'] });
    expect(added.lastChange).toEqual(lastChange);
  });

  it('Added competitor is polled: tells the polling schedule at once', async () => {
    competitors.create.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });
    snapshots.lastPolls.mockResolvedValueOnce([]);
    snapshots.lastChanges.mockResolvedValueOnce([]);

    await service.add({ id: 'acme-crm' });

    expect(schedule.add).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
  });

  it('refuses an id tracked now and does not tell the polling schedule', async () => {
    competitors.create.mockResolvedValueOnce(null);
    competitors.update.mockResolvedValueOnce(null);

    await expect(service.add({ id: 'acme-crm' })).rejects.toThrow(
      new CompetitorAlreadyTrackedError({ id: 'acme-crm' }),
    );

    expect(schedule.add).not.toHaveBeenCalled();
  });

  it('lists no competitors when none is tracked', async () => {
    competitors.find.mockResolvedValueOnce([]);
    snapshots.lastPolls.mockResolvedValueOnce([]);
    snapshots.lastChanges.mockResolvedValueOnce([]);

    const listed = await service.list();

    expect(listed).toEqual([]);
  });

  it('lists a competitor with both its last poll and its last change', async () => {
    competitors.find.mockResolvedValueOnce([{ id: 'acme-crm', createdAt: FIRST_ADDED }]);
    const lastPoll = { fetchedAt: '2026-12-01T13:00:00.000Z', outcome: 'LISTED', failure: null } as const;
    const lastChange = {
      fetchedAt: '2026-12-01T12:00:00.000Z',
      summary: 'The tagline now promises faster setup.',
      summarySource: 'LLM',
      summaryStatus: 'DONE',
      changes: null,
    } as const;
    snapshots.lastPolls.mockResolvedValueOnce([{ competitorId: 'acme-crm', lastPoll }]);
    snapshots.lastChanges.mockResolvedValueOnce([{ competitorId: 'acme-crm', lastChange }]);

    const listed = await service.list();

    expect(listed).toEqual([{ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll, lastChange }]);
  });

  it('lists competitors with ISO times in the order of the repository and their last poll', async () => {
    competitors.find.mockResolvedValueOnce([
      { id: 'acme-crm', createdAt: FIRST_ADDED },
      { id: 'orbit-hr', createdAt: new Date('2026-12-01T11:00:00.000Z') },
    ]);
    const lastPoll = { fetchedAt: '2026-12-01T12:00:00.000Z', outcome: 'FAILED', failure: 'TIMEOUT' } as const;
    snapshots.lastPolls.mockResolvedValueOnce([{ competitorId: 'acme-crm', lastPoll }]);
    snapshots.lastChanges.mockResolvedValueOnce([]);

    const listed = await service.list();

    expect(competitors.find).toHaveBeenCalledWith({ where: {} });
    expect(snapshots.lastPolls).toHaveBeenCalledWith({ competitorIds: ['acme-crm', 'orbit-hr'] });
    expect(listed).toEqual([
      { id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll, lastChange: null },
      { id: 'orbit-hr', createdAt: '2026-12-01T11:00:00.000Z', lastPoll: null, lastChange: null },
    ]);
  });

  it('The last change of each competitor', async () => {
    competitors.find.mockResolvedValueOnce([
      { id: 'acme-crm', createdAt: FIRST_ADDED },
      { id: 'orbit-hr', createdAt: FIRST_ADDED },
    ]);
    const lastChange = {
      fetchedAt: '2026-12-01T12:00:00.000Z',
      summary: 'The tagline now promises faster setup.',
      summarySource: 'LLM',
      summaryStatus: 'DONE',
      changes: null,
    } as const;
    snapshots.lastPolls.mockResolvedValueOnce([]);
    snapshots.lastChanges.mockResolvedValueOnce([{ competitorId: 'acme-crm', lastChange }]);

    const listed = await service.list();

    expect(snapshots.lastChanges).toHaveBeenCalledWith({ competitorIds: ['acme-crm', 'orbit-hr'] });
    expect(listed.map((competitor) => competitor.lastChange)).toEqual([lastChange, null]);
  });

  it('removes a tracked id', async () => {
    competitors.delete.mockResolvedValueOnce(true);

    await service.remove({ id: 'acme-crm' });

    expect(competitors.delete).toHaveBeenCalledWith({ where: { id: 'acme-crm' } });
    expect(schedule.remove).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
  });

  it('refuses to remove an id not tracked', async () => {
    competitors.delete.mockResolvedValueOnce(false);

    await expect(service.remove({ id: 'acme-crm' })).rejects.toThrow(new CompetitorNotTrackedError({ id: 'acme-crm' }));
    expect(schedule.remove).not.toHaveBeenCalled();
  });
});
