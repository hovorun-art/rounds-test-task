import { type Snapshot, SnapshotListSchema } from '@competitor-pulse/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchListingSourceResponse } from '../../src/domain/listing/listing-source.js';
import { POLL_INTERVAL_SECONDS, ServerUnderTest } from './server-under-test.js';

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

  async function pollsOf(id: string): Promise<Snapshot[]> {
    const response = await server.get(`/api/competitors/${id}/snapshots`);
    expect(response.status).toBe(200);
    return SnapshotListSchema.parse(await response.json());
  }

  describe('poll due competitors', () => {
    it('A tracked competitor is polled', async () => {
      await server.track('acme-crm');

      await server.pollOnce({ answer: server.listed() });

      expect(server.listingSource.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(await pollsOf('acme-crm')).toHaveLength(1);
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
      expect(await pollsOf('acme-crm')).toHaveLength(2);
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
      expect(await pollsOf('acme-crm')).toHaveLength(1);
    });
  });

  describe('keep every poll', () => {
    it('A listing is kept', async () => {
      await server.track('acme-crm');

      await server.pollOnce({
        answer: server.listed({ title: 'Acme CRM', tagline: 'Deals, simply', description: 'All deals.', price: '$49/mo' }),
      });

      const [poll] = await pollsOf('acme-crm');
      expect(poll).toMatchObject({
        outcome: 'LISTED',
        listing: {
          title: 'Acme CRM',
          tagline: 'Deals, simply',
          description: 'All deals.',
          price: { text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' },
        },
      });
    });

    it('Not listed is kept', async () => {
      await server.track('acme-crm');

      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      const [poll] = await pollsOf('acme-crm');
      expect(poll).toMatchObject({ outcome: 'NOT_LISTED', listing: null, failure: null });
    });
  });
});
