import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchListingSourceResponse } from '../../src/domain/listing/listing-source.js';
import {
  POLL_DEADLINE_SECONDS,
  POLL_INTERVAL_SECONDS,
  POLL_STUCK_MARGIN_SECONDS,
  ServerUnderTest,
} from './server-under-test.js';

describe('listing polling', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(async () => {
    await server.emptyDatabase();
    server.resetPolling();
  });

  describe('poll due competitors', () => {
    let answerHangingFetch: ((response: FetchListingSourceResponse) => void) | undefined;
    let hangingTick: Promise<void> | undefined;

    afterEach(async () => {
      answerHangingFetch?.({ kind: 'NOT_LISTED' });
      await hangingTick;
      answerHangingFetch = undefined;
      hangingTick = undefined;
    });

    it('A tracked competitor is polled', async () => {
      await server.track('acme-crm');

      await server.pollOnce({ answer: server.listed() });

      expect(server.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(await server.pollsOf('acme-crm')).toHaveLength(1);
    });

    it('A competitor polled within the interval is not polled again', async () => {
      await server.track('acme-crm');
      server.listingSource.fetch.mockResolvedValueOnce(server.listed());
      await server.tick();

      await server.tick();

      expect(server.listingSource.fetch).toHaveBeenCalledTimes(1);
    });

    it('A competitor is polled again after the interval', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });

      await server.pollOnce({ answer: server.listed() });

      expect(server.listingSource.fetch).toHaveBeenCalledTimes(2);
      expect(await server.pollsOf('acme-crm')).toHaveLength(2);
    });

    it('A removed competitor is not polled', async () => {
      await server.track('acme-crm');
      await server.delete('/api/competitors/acme-crm');

      await server.tick();

      expect(server.listingSource.fetch).not.toHaveBeenCalled();
    });

    it('A competitor with a poll in progress is not polled again', async () => {
      await server.track('acme-crm');
      server.listingSource.fetch.mockReturnValueOnce(new Promise((resolve) => (answerHangingFetch = resolve)));
      hangingTick = server.tick();
      await vi.waitFor(() => expect(server.listingSource.fetch).toHaveBeenCalledTimes(1));
      server.advanceTime({ seconds: POLL_INTERVAL_SECONDS + 1 });

      await server.tick();

      expect(server.listingSource.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('finish a stuck poll', () => {
    it('A poll left by a crash is finished', async () => {
      await server.track('acme-crm');
      await server.seedPollInProgress({ competitorId: 'acme-crm' });
      server.advanceTime({ seconds: POLL_DEADLINE_SECONDS + POLL_STUCK_MARGIN_SECONDS + 1 });
      server.listingSource.fetch.mockResolvedValueOnce(server.listed());

      await server.tick();

      const [newest, oldest] = await server.pollsOf('acme-crm');
      expect(oldest).toMatchObject({ outcome: 'FAILED', failure: 'INTERRUPTED' });
      expect(newest).toMatchObject({ outcome: 'LISTED' });
    });
  });

  describe('run with the app', () => {
    let running: ServerUnderTest;

    // Starting a server takes a fresh PostgreSQL, longer than a test may take.
    beforeAll(async () => {
      running = await ServerUnderTest.start({ autoStart: true });
    });

    it('Added competitor is polled: the loop starts with the app, polls an added competitor at once and stops when it closes', async () => {
      running.listingSource.fetch.mockResolvedValueOnce(running.listed()).mockResolvedValueOnce(running.listed());
      await running.track('acme-crm');
      // The first poll shows the loop has made its first refresh; the next refresh is a minute away.
      await vi.waitFor(() => expect(running.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' }), {
        timeout: 5000,
      });
      await running.track('orbit-hr');
      await vi.waitFor(() => expect(running.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'orbit-hr' }), {
        timeout: 5000,
      });

      await running.stop();

      expect(running.listingSource.fetch).toHaveBeenCalledTimes(2);
    }, 30_000); // stopping it also stops its PostgreSQL
  });

  describe('one of two instances', () => {
    let instance: ServerUnderTest;

    // acme-crm and ferry-pay fall to instance 0 of 2, orbit-hr to instance 1.
    beforeAll(async () => {
      instance = await ServerUnderTest.start({
        env: { POLL_INSTANCE_INDEX: '0', POLL_INSTANCE_COUNT: '2', SOURCE_REQUESTS_PER_SECOND: '4', PARTITION_DAYS_AHEAD: '10' },
      });
    });

    afterAll(() => instance.stop());

    beforeEach(async () => {
      await instance.emptyDatabase();
      instance.resetPolling();
    });

    it('Each instance polls its share', async () => {
      await instance.track('acme-crm');
      await instance.track('orbit-hr');
      await instance.track('ferry-pay');
      instance.listingSource.fetch.mockResolvedValueOnce(instance.listed()).mockResolvedValueOnce(instance.listed());

      await instance.tick();

      expect(instance.listingSource.fetch).toHaveBeenCalledTimes(2);
      expect(instance.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(instance.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'ferry-pay' });
    });

    it('Requests are spaced by the rate divided between the instances', async () => {
      await instance.track('acme-crm');
      await instance.track('ferry-pay');
      const sentAt: number[] = [];
      const answerAndNote = async () => {
        sentAt.push(Date.now());
        return instance.listed();
      };
      instance.listingSource.fetch.mockImplementationOnce(answerAndNote).mockImplementationOnce(answerAndNote);

      await instance.tick();

      // 4 requests a second shared by 2 instances: 2 a second, 500 ms apart (a timer may fire a millisecond early).
      expect(sentAt[1]! - sentAt[0]!).toBeGreaterThanOrEqual(499);
    });

    it('Polls are stored on any day: the partition job makes the configured days ahead at start', async () => {
      await instance.track('acme-crm');
      instance.listingSource.fetch.mockResolvedValueOnce(instance.listed());
      instance.advanceTime({ seconds: 9 * 24 * 60 * 60 });

      // The job runs beside the first ticks; a poll that found no partition yet is tried again after the interval.
      await vi.waitFor(async () => {
        await instance.pollOnce({ answer: instance.listed() });
        expect(await instance.pollsOf('acme-crm')).toHaveLength(1);
      });
    });
  });
});
