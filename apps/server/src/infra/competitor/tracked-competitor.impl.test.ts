import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { TrackedCompetitorImpl } from './tracked-competitor.impl.js';

describe('TrackedCompetitorImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  let tracked: TrackedCompetitorImpl;

  beforeEach(() => {
    mockReset(competitors);
    tracked = new TrackedCompetitorImpl({ competitors });
  });

  it('accepts an id tracked now', async () => {
    competitors.find.mockResolvedValueOnce([{ id: 'acme-crm', createdAt: new Date('2026-12-01T09:00:00.000Z') }]);

    await expect(tracked.require({ id: 'acme-crm' })).resolves.toBeUndefined();

    expect(competitors.find).toHaveBeenCalledWith({ where: { id: 'acme-crm' } });
  });

  it('refuses an id not tracked now', async () => {
    competitors.find.mockResolvedValueOnce([]);

    await expect(tracked.require({ id: 'ferry-pay' })).rejects.toThrow(new CompetitorNotTrackedError({ id: 'ferry-pay' }));

    expect(competitors.find).toHaveBeenCalledWith({ where: { id: 'ferry-pay' } });
  });
});
