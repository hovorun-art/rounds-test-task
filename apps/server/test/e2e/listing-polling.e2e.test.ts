import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
      let answer!: (response: FetchListingSourceResponse) => void;
      server.listingSource.fetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const firstTick = server.tick();
      await vi.waitFor(() => expect(server.listingSource.fetch).toHaveBeenCalledTimes(1));
      server.advanceTime({ seconds: POLL_INTERVAL_SECONDS + 1 });

      await server.tick();

      expect(server.listingSource.fetch).toHaveBeenCalledTimes(1);
      answer({ kind: 'NOT_LISTED' });
      await firstTick;
      expect(await server.pollsOf('acme-crm')).toHaveLength(1);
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
});
