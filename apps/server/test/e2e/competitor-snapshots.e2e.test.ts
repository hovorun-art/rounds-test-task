import {
  PricePointListSchema,
  type PricePoint,
  type Snapshot,
  SnapshotListSchema,
} from '@competitor-pulse/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../src/domain/snapshot/snapshot-repository.js';
import { ServerUnderTest } from './server-under-test.js';

describe('competitor snapshots', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(async () => {
    await server.emptyDatabase();
    server.resetPolling();
  });

  async function pollsOf(id: string, query = ''): Promise<Snapshot[]> {
    const response = await server.get(`/api/competitors/${id}/snapshots${query}`);
    expect(response.status).toBe(200);
    return SnapshotListSchema.parse(await response.json());
  }

  async function pricesOf(id: string): Promise<PricePoint[]> {
    const response = await server.get(`/api/competitors/${id}/prices`);
    expect(response.status).toBe(200);
    return PricePointListSchema.parse(await response.json());
  }

  /** Stores finished not-listed polls one second apart: more than a route can make in a test. */
  async function seedPolls(id: string, count: number): Promise<void> {
    const snapshots = server.provider<SnapshotRepository>(SNAPSHOT_REPOSITORY);
    for (let second = 1; second <= count; second++) {
      const poll = await snapshots.add({ competitorId: id });
      await snapshots.finish({
        id: poll.id,
        fetchedAt: new Date(Date.UTC(2026, 11, 1, 10, 0, second)),
        outcome: 'NOT_LISTED',
        failure: null,
        stateId: null,
        changed: false,
      });
    }
  }

  describe('list', () => {
    it('Polls newest first', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Second' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Third' }) });

      const polls = await pollsOf('acme-crm');

      expect(polls.map((poll) => poll.listing?.title)).toEqual(['Third', 'Second', 'First']);
      expect(polls[0]?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('A listed poll carries its listing', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ tagline: null, price: '$49/mo' }) });

      const [poll] = await pollsOf('acme-crm');

      expect(poll).toMatchObject({
        outcome: 'LISTED',
        listing: {
          title: 'Acme CRM',
          tagline: null,
          description: 'Tracks deals and contacts.',
          price: { text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' },
        },
      });
    });

    it('A failed poll carries its reason', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: { kind: 'FAILED', failure: 'TIMEOUT' } });

      const [poll] = await pollsOf('acme-crm');

      expect(poll).toMatchObject({ outcome: 'FAILED', failure: 'TIMEOUT', listing: null, changed: false });
    });

    it('A not-listed poll', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      const [poll] = await pollsOf('acme-crm');

      expect(poll).toMatchObject({ outcome: 'NOT_LISTED', listing: null, failure: null });
    });

    it('A poll in progress is not listed', async () => {
      await server.track('acme-crm');
      await server.provider<SnapshotRepository>(SNAPSHOT_REPOSITORY).add({ competitorId: 'acme-crm' });

      expect(await pollsOf('acme-crm')).toEqual([]);
    });

    it('A changed poll carries what was before', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });
      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      const [poll] = await pollsOf('acme-crm');

      expect(poll).toMatchObject({
        changed: true,
        listing: { price: { text: '$59/mo' } },
        previous: { outcome: 'LISTED', listing: { price: { text: '$49/mo' } } },
      });
    });

    it('Older pages', async () => {
      await server.track('acme-crm');
      await seedPolls('acme-crm', 105);
      const firstPage = await pollsOf('acme-crm');

      const secondPage = await pollsOf('acme-crm', `?before=${firstPage[99]!.fetchedAt}`);

      expect(firstPage).toHaveLength(100);
      expect(secondPage).toHaveLength(5);
      expect(secondPage.map((poll) => poll.fetchedAt)).toEqual([
        '2026-12-01T10:00:05.000Z',
        '2026-12-01T10:00:04.000Z',
        '2026-12-01T10:00:03.000Z',
        '2026-12-01T10:00:02.000Z',
        '2026-12-01T10:00:01.000Z',
      ]);
    });

    it('Only changed polls', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Second' }) });

      const polls = await pollsOf('acme-crm', '?changed=true');

      expect(polls.map((poll) => poll.listing?.title)).toEqual(['Second']);
    });

    it('Timeline of an id not tracked', async () => {
      const response = await server.get('/api/competitors/acme-crm/snapshots');

      await server.expectErrorBody(response, 404, 'NOT_FOUND');
    });

    it('History comes back with the id', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      await server.delete('/api/competitors/acme-crm');
      await server.track('acme-crm');

      expect(await pollsOf('acme-crm')).toHaveLength(1);
    });

    it.each(['?before=yesterday', '?changed=maybe'])('Invalid query is refused: %s', async (query) => {
      await server.track('acme-crm');

      const response = await server.get(`/api/competitors/acme-crm/snapshots${query}`);

      await server.expectErrorBody(response, 400, 'VALIDATION_FAILED');
    });
  });

  describe('prices', () => {
    it('Price points at each change', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$39/mo' }) });
      await server.pollOnce({ answer: server.listed({ price: '$39/mo' }) });
      await server.pollOnce({ answer: server.listed({ price: '$39/mo' }) });
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      const points = await pricesOf('acme-crm');

      expect(points.map((point) => point.price?.text ?? null)).toEqual(['$39/mo', '$49/mo', null]);
    });

    it('Prices of an id not tracked', async () => {
      const response = await server.get('/api/competitors/acme-crm/prices');

      await server.expectErrorBody(response, 404, 'NOT_FOUND');
    });
  });
});
