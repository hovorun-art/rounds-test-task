import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { SnapshotPartitions } from '../../domain/snapshot/snapshot-partitions.js';
import { PartitionJobImpl } from './partition-job.impl.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const RETENTION_START = new Date('2026-09-03T10:00:00.000Z');

describe('PartitionJobImpl', () => {
  const partitions = mockDeep<SnapshotPartitions>();
  const logger = mockDeep<Logger>();
  let now: Date;
  const clock: Clock = { now: () => now };
  /** A sleep moves the clock by what it slept and lets the other work run. */
  const sleep = vi.fn<Sleeper['sleep']>(async ({ ms }) => {
    now = new Date(now.getTime() + ms);
    await new Promise((resolve) => setImmediate(resolve));
  });
  const sleeper: Sleeper = { sleep };
  let job: PartitionJobImpl;

  beforeEach(() => {
    [partitions, logger].forEach((mock) => mockReset(mock));
    sleep.mockClear();
    now = NOW;
    job = new PartitionJobImpl(
      { partitions, clock, sleeper, logger },
      { retentionDays: 90, daysAhead: 7, maxAttempts: 3, backoffSeconds: 60 },
    );
  });

  /** One run of the partitions that does nothing. */
  const runsCleanly = () => {
    partitions.makeDays.mockResolvedValueOnce({ made: [] });
    partitions.expireDays.mockResolvedValueOnce({ expired: [] });
    partitions.deleteUnusedStates.mockResolvedValueOnce({ deleted: 0 });
    partitions.deleteOldBanners.mockResolvedValueOnce({ deleted: 0 });
  };
  const makeDaysTimes = () => partitions.makeDays.mock.calls.map(([{ today }]) => today.toISOString());

  describe('a run', () => {
    it('Days missed while stopped are caught up', async () => {
      partitions.makeDays.mockResolvedValueOnce({ made: ['2026-12-02', '2026-12-03'] });
      partitions.expireDays.mockResolvedValueOnce({ expired: ['2026-09-01', '2026-09-02'] });
      partitions.deleteUnusedStates.mockResolvedValueOnce({ deleted: 0 });
      partitions.deleteOldBanners.mockResolvedValueOnce({ deleted: 0 });

      await job.run();

      expect(partitions.makeDays).toHaveBeenCalledWith({ today: NOW, daysAhead: 7 });
      expect(partitions.expireDays).toHaveBeenCalledWith({ before: RETENTION_START });
      expect(partitions.deleteUnusedStates).toHaveBeenCalledWith({ before: RETENTION_START });
      expect(logger.info).toHaveBeenCalledWith({
        message: 'Partitions kept',
        details: {
          made: ['2026-12-02', '2026-12-03'],
          expired: ['2026-09-01', '2026-09-02'],
          statesDeleted: 0,
          bannersDeleted: 0,
        },
      });
    });

    it('Old banners are deleted: the banners last seen before the retention start', async () => {
      partitions.makeDays.mockResolvedValueOnce({ made: [] });
      partitions.expireDays.mockResolvedValueOnce({ expired: [] });
      partitions.deleteUnusedStates.mockResolvedValueOnce({ deleted: 0 });
      partitions.deleteOldBanners.mockResolvedValueOnce({ deleted: 4 });

      await job.run();

      expect(partitions.deleteOldBanners).toHaveBeenCalledWith({ before: RETENTION_START });
      expect(logger.info).toHaveBeenCalledWith({
        message: 'Partitions kept',
        details: { made: [], expired: [], statesDeleted: 0, bannersDeleted: 4 },
      });
    });

    it('makes the days ahead, then expires days, deletes unused states and last old banners', async () => {
      const order: string[] = [];
      partitions.makeDays.mockImplementationOnce(async () => {
        order.push('make');
        return { made: [] };
      });
      partitions.expireDays.mockImplementationOnce(async () => {
        order.push('expire');
        return { expired: [] };
      });
      partitions.deleteUnusedStates.mockImplementationOnce(async () => {
        order.push('states');
        return { deleted: 0 };
      });
      partitions.deleteOldBanners.mockImplementationOnce(async () => {
        order.push('banners');
        return { deleted: 0 };
      });

      await job.run();

      expect(order).toEqual(['make', 'expire', 'states', 'banners']);
    });
  });

  describe('a failed run', () => {
    it('A failed run is retried', async () => {
      partitions.makeDays.mockResolvedValueOnce({ made: [] }).mockResolvedValueOnce({ made: [] });
      partitions.expireDays.mockRejectedValueOnce(new Error('lock timeout')).mockResolvedValueOnce({ expired: ['2026-09-02'] });
      partitions.deleteUnusedStates.mockResolvedValueOnce({ deleted: 0 });
      partitions.deleteOldBanners.mockResolvedValueOnce({ deleted: 0 });

      await job.run();

      expect(logger.error).toHaveBeenCalledWith({
        message: 'Partition run failed',
        details: { attempt: 1, error: 'Error: lock timeout' },
      });
      expect(makeDaysTimes()).toEqual(['2026-12-02T10:00:00.000Z', '2026-12-02T10:01:00.000Z']);
      expect(partitions.expireDays).toHaveBeenCalledTimes(2);
      expect(partitions.deleteUnusedStates).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith({
        message: 'Partitions kept',
        details: { made: [], expired: ['2026-09-02'], statesDeleted: 0, bannersDeleted: 0 },
      });
    });

    it('waits longer after each failure', async () => {
      partitions.makeDays.mockRejectedValueOnce(new Error('one')).mockRejectedValueOnce(new Error('two'));
      runsCleanly();

      await job.run();

      expect(makeDaysTimes()).toEqual(['2026-12-02T10:00:00.000Z', '2026-12-02T10:01:00.000Z', '2026-12-02T10:03:00.000Z']);
      expect(logger.error).toHaveBeenCalledTimes(2);
    });

    it('gives up after the configured attempts without throwing', async () => {
      partitions.makeDays
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce(new Error('down'));

      await expect(job.run()).resolves.toBeUndefined();

      expect(partitions.makeDays).toHaveBeenCalledTimes(3);
      expect(logger.error).toHaveBeenCalledTimes(3);
      expect(partitions.expireDays).not.toHaveBeenCalled();
    });

    it('runs again at the next UTC midnight after giving up', async () => {
      now = new Date('2026-12-02T23:50:00.000Z');
      partitions.makeDays
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce(new Error('down'));
      runsCleanly();

      job.start();
      await vi.waitFor(() => expect(partitions.deleteUnusedStates).toHaveBeenCalled());
      await job.stop();

      expect(makeDaysTimes()).toEqual([
        '2026-12-02T23:50:00.000Z',
        '2026-12-02T23:51:00.000Z',
        '2026-12-02T23:53:00.000Z',
        '2026-12-03T00:00:00.000Z',
      ]);
    });

    it('stops during the pause after a failure without trying again', async () => {
      partitions.makeDays.mockRejectedValueOnce(new Error('down'));
      let wake = () => {};
      sleep.mockImplementationOnce(() => new Promise((resolve) => (wake = resolve)));

      job.start();
      await vi.waitFor(() => expect(sleep).toHaveBeenCalled());
      const stopping = job.stop();
      wake();
      await stopping;

      expect(partitions.makeDays).toHaveBeenCalledTimes(1);
    });
  });

  describe('running on its own', () => {
    it('runs at start and again at the next UTC midnight', async () => {
      now = new Date('2026-12-02T23:59:57.000Z');
      runsCleanly();
      runsCleanly();

      job.start();
      await vi.waitFor(() => expect(partitions.makeDays).toHaveBeenCalledTimes(2));
      await job.stop();

      expect(partitions.makeDays).toHaveBeenNthCalledWith(1, { today: new Date('2026-12-02T23:59:57.000Z'), daysAhead: 7 });
      expect(partitions.makeDays).toHaveBeenNthCalledWith(2, { today: new Date('2026-12-03T00:00:00.000Z'), daysAhead: 7 });
      expect(partitions.expireDays).toHaveBeenNthCalledWith(2, {
        before: new Date('2026-09-04T00:00:00.000Z'),
      });
    });

    it('stops while waiting for midnight', async () => {
      runsCleanly();
      let wake = () => {};
      sleep.mockImplementationOnce(() => new Promise((resolve) => (wake = resolve)));

      job.start();
      await vi.waitFor(() => expect(sleep).toHaveBeenCalled());
      const stopping = job.stop();
      wake();
      await stopping;

      expect(partitions.makeDays).toHaveBeenCalledTimes(1);
    });
  });
});
