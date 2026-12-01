import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorAlreadyTrackedError, CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { CompetitorServiceImpl } from './competitor-service.impl.js';

const FIRST_ADDED = new Date('2026-12-01T10:00:00.000Z');

describe('CompetitorServiceImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  let service: CompetitorServiceImpl;

  beforeEach(() => {
    mockReset(competitors);
    service = new CompetitorServiceImpl({ competitors });
  });

  it('adds a new id', async () => {
    competitors.create.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });

    const added = await service.add({ id: 'acme-crm' });

    expect(added).toEqual({ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z' });
    expect(competitors.update).not.toHaveBeenCalled();
  });

  it('brings back a removed id with the createdAt of its first add', async () => {
    competitors.create.mockResolvedValueOnce(null);
    competitors.update.mockResolvedValueOnce({ id: 'acme-crm', createdAt: FIRST_ADDED });

    const added = await service.add({ id: 'acme-crm' });

    expect(added).toEqual({ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z' });
    expect(competitors.update).toHaveBeenCalledWith({ id: 'acme-crm', deleted: true, data: { deletedAt: null } });
  });

  it('refuses an id tracked now', async () => {
    competitors.create.mockResolvedValueOnce(null);
    competitors.update.mockResolvedValueOnce(null);

    await expect(service.add({ id: 'acme-crm' })).rejects.toThrow(new CompetitorAlreadyTrackedError({ id: 'acme-crm' }));
  });

  it('lists competitors with ISO times in the order of the repository', async () => {
    competitors.list.mockResolvedValueOnce([
      { id: 'acme-crm', createdAt: FIRST_ADDED },
      { id: 'orbit-hr', createdAt: new Date('2026-12-01T11:00:00.000Z') },
    ]);

    const listed = await service.list();

    expect(listed).toEqual([
      { id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z' },
      { id: 'orbit-hr', createdAt: '2026-12-01T11:00:00.000Z' },
    ]);
  });

  it('removes a tracked id', async () => {
    competitors.remove.mockResolvedValueOnce(true);

    await service.remove({ id: 'acme-crm' });

    expect(competitors.remove).toHaveBeenCalledWith({ id: 'acme-crm' });
  });

  it('refuses to remove an id not tracked', async () => {
    competitors.remove.mockResolvedValueOnce(false);

    await expect(service.remove({ id: 'acme-crm' })).rejects.toThrow(new CompetitorNotTrackedError({ id: 'acme-crm' }));
  });
});
