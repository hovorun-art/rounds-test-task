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

  describe('a server with its own rate and partition days ahead', () => {
    let configured: ServerUnderTest;

    beforeAll(async () => {
      configured = await ServerUnderTest.start({
        env: { SOURCE_REQUESTS_PER_SECOND: '4', PARTITION_DAYS_AHEAD: '10' },
      });
    });

    afterAll(() => configured.stop());

    beforeEach(async () => {
      await configured.emptyDatabase();
      configured.resetPolling();
    });

    it('Requests are spaced by the rate', async () => {
      await configured.track('acme-crm');
      await configured.track('ferry-pay');
      const sentAt: number[] = [];
      const answerAndNote = async () => {
        sentAt.push(Date.now());
        return configured.listed();
      };
      configured.listingSource.fetch.mockImplementationOnce(answerAndNote).mockImplementationOnce(answerAndNote);

      await configured.tick();

      // 4 requests a second: 250 ms apart (a timer may fire a millisecond early), well short of 2 a second.
      expect(sentAt[1]! - sentAt[0]!).toBeGreaterThanOrEqual(249);
      expect(sentAt[1]! - sentAt[0]!).toBeLessThan(450);
    });

    it('Polls are stored on any day: the partition job makes the configured days ahead at start', async () => {
      await configured.track('acme-crm');
      configured.listingSource.fetch.mockResolvedValueOnce(configured.listed());
      configured.advanceTime({ seconds: 9 * 24 * 60 * 60 });

      // The job runs beside the first ticks; a poll that found no partition yet is tried again after the interval.
      await vi.waitFor(async () => {
        await configured.pollOnce({ answer: configured.listed() });
        expect(await configured.pollsOf('acme-crm')).toHaveLength(1);
      });
    });
  });

  describe('mark changed polls: a field the answer lacks', () => {
    const NOT_LISTED: FetchListingSourceResponse = { kind: 'NOT_LISTED' };
    const TIMEOUT: FetchListingSourceResponse = { kind: 'FAILED', failure: 'TIMEOUT' };

    /** Tracks `acme-crm`, polls it once per answer and returns its polls, the newest first. */
    const pollsAfter = async (...answers: FetchListingSourceResponse[]) => {
      await server.track('acme-crm');
      for (const answer of answers) {
        await server.pollOnce({ answer });
      }
      return server.pollsOf('acme-crm');
    };

    it('A lacking field is kept', async () => {
      const [lacking] = await pollsAfter(server.listed({ tagline: 'Sell more' }), server.listed({ tagline: undefined }));

      expect(lacking).toMatchObject({ changed: false, listing: { tagline: 'Sell more' } });
    });

    it('A lacking field with a real change', async () => {
      const [lacking] = await pollsAfter(
        server.listed({ tagline: 'Sell more', price: '$49/mo' }),
        server.listed({ tagline: '', price: '$59/mo' }),
      );

      expect(lacking).toMatchObject({
        changed: true,
        listing: { tagline: 'Sell more', price: { text: '$59/mo' } },
        changes: ['PRICE_CHANGED'],
      });
    });

    it('A missing field is a change', async () => {
      const [third, second] = await pollsAfter(
        server.listed({ tagline: 'Sell more' }),
        server.listed({ tagline: null }),
        server.listed({ tagline: null }),
      );

      expect(second).toMatchObject({ changed: false, listing: { tagline: 'Sell more' } });
      expect(third).toMatchObject({ changed: true, listing: { tagline: null }, changes: ['TAGLINE_REMOVED'] });
    });

    it('A field back after one lacking poll', async () => {
      const [back, lacking] = await pollsAfter(
        server.listed({ tagline: 'Sell more' }),
        server.listed({ tagline: null }),
        server.listed({ tagline: 'Sell more' }),
      );

      expect([lacking!.changed, back!.changed]).toEqual([false, false]);
    });

    it('A lacking field already empty', async () => {
      const [lacking] = await pollsAfter(server.listed({ tagline: '' }), server.listed({ tagline: null }));

      expect(lacking).toMatchObject({ changed: false, listing: { tagline: null } });
    });

    it('A lacking field on the first poll', async () => {
      const [first] = await pollsAfter(server.listed({ tagline: null }));

      expect(first).toMatchObject({ changed: false, listing: { tagline: null } });
    });

    it('A lacking field across a delisting', async () => {
      const [back] = await pollsAfter(server.listed({ tagline: 'Sell more' }), NOT_LISTED, server.listed({ tagline: null }));

      expect(back).toMatchObject({ changed: true, listing: { tagline: 'Sell more' } });
    });

    it('The run counts listed polls only', async () => {
      const [last] = await pollsAfter(
        server.listed({ tagline: 'Sell more' }),
        server.listed({ tagline: null }),
        NOT_LISTED,
        TIMEOUT,
        server.listed({ tagline: null }),
      );

      expect(last!.listing!.tagline).toBeNull();
    });
  });
});
