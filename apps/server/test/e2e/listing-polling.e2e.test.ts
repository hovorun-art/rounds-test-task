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

    it('The loop starts with the app and stops when it closes', async () => {
      running.listingSource.fetch.mockResolvedValueOnce(running.listed());
      await running.track('acme-crm');
      await vi.waitFor(() => expect(running.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' }), {
        timeout: 5000,
      });

      await running.stop();

      expect(running.listingSource.fetch).toHaveBeenCalledTimes(1);
    }, 30_000); // stopping it also stops its PostgreSQL
  });
});
