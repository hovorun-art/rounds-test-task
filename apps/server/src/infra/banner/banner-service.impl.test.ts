import type { Clock } from '@competitor-pulse/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { BannerRepository } from '../../domain/banner/banner-repository.js';
import { BannerServiceImpl } from './banner-service.impl.js';

const AT_10_00 = new Date('2026-12-03T10:00:00.000Z');
const NOW = new Date('2026-12-03T12:00:00.000Z');

/** The write that moves `Spring sale` of `acme-crm` to 10:00, only when it was seen before. */
const movedTo10 = {
  where: { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: { lt: AT_10_00 } },
  data: { lastSeenAt: AT_10_00 },
};
const added = { competitorId: 'acme-crm', text: 'Spring sale', lastSeenAt: AT_10_00 };

describe('BannerServiceImpl', () => {
  const banners = mockDeep<BannerRepository>();
  const competitors = mockDeep<CompetitorRepository>();
  const clock = mockDeep<Clock>();
  let service: BannerServiceImpl;

  beforeEach(() => {
    [banners, competitors, clock].forEach((mock) => mockReset(mock));
    service = new BannerServiceImpl({ banners, competitors, clock });
  });

  const see = () => service.see({ competitorId: 'acme-crm', text: 'Spring sale', seenAt: AT_10_00 });

  describe('see', () => {
    it('moves the last-seen time of a banner it has', async () => {
      banners.update.mockResolvedValueOnce(1);

      await see();

      expect(banners.update).toHaveBeenCalledWith(movedTo10);
      expect(banners.create).not.toHaveBeenCalled();
    });

    it('adds a banner it does not have', async () => {
      banners.update.mockResolvedValueOnce(0);
      banners.create.mockResolvedValueOnce(added);

      await see();

      expect(banners.create).toHaveBeenCalledWith(added);
    });

    it.each([
      { scenario: 'A late poll keeps the newer sighting', secondUpdate: 0 },
      { scenario: 'Two polls add the same new banner at once', secondUpdate: 1 },
    ])('$scenario: the held text is moved forward only', async ({ secondUpdate }) => {
      banners.update.mockResolvedValueOnce(0);
      banners.create.mockResolvedValueOnce(null);
      banners.update.mockResolvedValueOnce(secondUpdate);

      await expect(see()).resolves.toBeUndefined();

      expect(banners.create).toHaveBeenCalledWith(added);
      expect(banners.update).toHaveBeenCalledTimes(2);
      expect(banners.update).toHaveBeenLastCalledWith(movedTo10);
    });
  });

  describe('recent', () => {
    it('reads the banners of the competitor seen within the last 24 hours, newest first', async () => {
      competitors.find.mockResolvedValueOnce([{ id: 'acme-crm', createdAt: AT_10_00 }]);
      clock.now.mockReturnValueOnce(NOW);
      banners.find.mockResolvedValueOnce([added]);

      const recent = await service.recent({ competitorId: 'acme-crm' });

      expect(competitors.find).toHaveBeenCalledWith({ where: { id: 'acme-crm' } });
      expect(banners.find).toHaveBeenCalledWith({
        where: { competitorId: 'acme-crm', lastSeenAt: { gte: new Date('2026-12-02T12:00:00.000Z') } },
        order: { by: 'lastSeenAt', direction: 'desc' },
      });
      expect(recent).toEqual([{ text: 'Spring sale', lastSeenAt: '2026-12-03T10:00:00.000Z' }]);
    });

    it('refuses an id not tracked now', async () => {
      competitors.find.mockResolvedValueOnce([]);

      await expect(service.recent({ competitorId: 'ferry-pay' })).rejects.toBeInstanceOf(CompetitorNotTrackedError);

      expect(competitors.find).toHaveBeenCalledWith({ where: { id: 'ferry-pay' } });
      expect(banners.find).not.toHaveBeenCalled();
    });
  });
});
