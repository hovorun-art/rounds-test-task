import { CurrentListingSchema, ErrorBodySchema, PricePointListSchema, type PricePoint } from '@competitor-pulse/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

  async function pricesOf(id: string): Promise<PricePoint[]> {
    const response = await server.get(`/api/competitors/${id}/prices`);
    expect(response.status).toBe(200);
    return PricePointListSchema.parse(await response.json());
  }

  /**
   * Stores finished not-listed polls one second apart, ending a day ago so they stay inside the retention; answers
   * their finish times, oldest first.
   */
  async function seedPolls(id: string, count: number): Promise<string[]> {
    const lastSecond = Math.floor(Date.now() / 1000) * 1000 - 24 * 60 * 60 * 1000;
    const fetchedAt: string[] = [];
    for (let back = count - 1; back >= 0; back--) {
      const time = new Date(lastSecond - back * 1000);
      await server.seedPoll({ competitorId: id, fetchedAt: time });
      fetchedAt.push(time.toISOString());
    }
    return fetchedAt;
  }

  describe('list', () => {
    it('Polls newest first', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Second' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Third' }) });

      const polls = await server.pollsOf('acme-crm');

      expect(polls.map((poll) => poll.listing?.title)).toEqual(['Third', 'Second', 'First']);
      expect(polls[0]?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('A listed poll carries its listing (A listing is kept)', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ tagline: null, price: '$49/mo' }) });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({
        outcome: 'LISTED',
        changed: false,
        previous: null,
        listing: {
          title: 'Acme CRM',
          tagline: null,
          description: 'Tracks deals and contacts.',
          price: { text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' },
        },
      });
    });

    it('A listed poll carries what its answer lacked', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ tagline: 'Sell more' }) });
      await server.pollOnce({ answer: server.listed({ tagline: null }) });

      const [lacking, whole] = await server.pollsOf('acme-crm');

      expect(lacking).toMatchObject({ outcome: 'LISTED', missing: ['TAGLINE'], listing: { tagline: 'Sell more' } });
      expect(whole).toMatchObject({ outcome: 'LISTED', missing: [] });
    });

    it('Flat listing fields', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$29/mo' }) });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({
        title: 'Acme CRM',
        tagline: 'CRM for small teams',
        price: '$29/mo',
        description: 'Tracks deals and contacts.',
      });
    });

    it('Flat fields without a listing', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({ title: null, tagline: null, price: null, description: null });
    });

    it('Listed again with a new price', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });
      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({ summary: 'Listed again. Price changed from $49/mo to $59/mo.', summarySource: 'CODE' });
    });

    it('A failed poll carries its reason', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: { kind: 'FAILED', failure: 'TIMEOUT' } });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({ outcome: 'FAILED', failure: 'TIMEOUT', listing: null, changed: false });
    });

    it('A not-listed poll (Not listed is kept)', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({ outcome: 'NOT_LISTED', listing: null, failure: null });
    });

    it('A poll in progress is not listed', async () => {
      await server.track('acme-crm');
      await server.seedPollInProgress({ competitorId: 'acme-crm' });

      expect(await server.pollsOf('acme-crm')).toEqual([]);
    });

    it('A changed poll carries what was before', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });
      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      const [poll] = await server.pollsOf('acme-crm');

      expect(poll).toMatchObject({
        changed: true,
        listing: { price: { text: '$59/mo' } },
        previous: { outcome: 'LISTED', listing: { price: { text: '$49/mo' } } },
      });
    });

    it('Older pages', async () => {
      await server.track('acme-crm');
      const seeded = await seedPolls('acme-crm', 105);
      const firstPage = await server.pollsOf('acme-crm');

      const secondPage = await server.pollsOf('acme-crm', `?before=${firstPage[99]!.fetchedAt}`);

      expect(firstPage).toHaveLength(100);
      expect(secondPage).toHaveLength(5);
      expect(secondPage.map((poll) => poll.fetchedAt)).toEqual([seeded[4], seeded[3], seeded[2], seeded[1], seeded[0]]);
    });

    it('Expired polls are not listed', async () => {
      await server.track('acme-crm');
      const day = 24 * 60 * 60 * 1000;
      await server.seedPoll({ competitorId: 'acme-crm', fetchedAt: new Date(Date.now() - 91 * day) });
      await server.seedPoll({ competitorId: 'acme-crm', fetchedAt: new Date(Date.now() - day) });

      const polls = await server.pollsOf('acme-crm');

      expect(polls).toHaveLength(1);
    });

    it('Only changed polls', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Second' }) });

      const polls = await server.pollsOf('acme-crm', '?changed=true');

      expect(polls.map((poll) => poll.listing?.title)).toEqual(['Second']);
    });

    it('changed=false returns every poll', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'First' }) });
      await server.pollOnce({ answer: server.listed({ title: 'Second' }) });

      const polls = await server.pollsOf('acme-crm', '?changed=false');

      expect(polls).toHaveLength(3);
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

      expect(await server.pollsOf('acme-crm')).toHaveLength(1);
    });

    it.each([
      ['?before=yesterday', 'before'],
      ['?changed=maybe', 'changed'],
    ])('Invalid query is refused: %s', async (query, field) => {
      await server.track('acme-crm');

      const response = await server.get(`/api/competitors/acme-crm/snapshots${query}`);

      const body = ErrorBodySchema.parse(await response.clone().json());
      await server.expectErrorBody(response, 400, 'VALIDATION_FAILED');
      expect(body.details).toMatchObject({ issues: [expect.objectContaining({ path: [field] })] });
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
      const polls = await server.pollsOf('acme-crm');

      expect(points.map((point) => point.price?.text ?? null)).toEqual(['$39/mo', '$49/mo', null]);
      expect(points.map((point) => point.fetchedAt)).toEqual([polls[4]!.fetchedAt, polls[1]!.fetchedAt, polls[0]!.fetchedAt]);
    });

    it('A failed poll between two prices holds no point', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$39/mo' }) });
      await server.pollOnce({ answer: { kind: 'FAILED', failure: 'TIMEOUT' } });
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });

      const points = await pricesOf('acme-crm');
      const polls = await server.pollsOf('acme-crm');

      expect(points.map((point) => point.price?.text)).toEqual(['$39/mo', '$49/mo']);
      expect(points.map((point) => point.fetchedAt)).toEqual([polls[2]!.fetchedAt, polls[0]!.fetchedAt]);
    });

    it('A tracked id without polls has no price points', async () => {
      await server.track('acme-crm');

      expect(await pricesOf('acme-crm')).toEqual([]);
    });

    it('Prices of an id not tracked', async () => {
      const response = await server.get('/api/competitors/acme-crm/prices');

      await server.expectErrorBody(response, 404, 'NOT_FOUND');
    });
  });

  describe('current', () => {
    it('A listed competitor with the time each field got its value', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ tagline: 'Sell more' }) });
      await server.pollOnce({ answer: server.listed({ tagline: 'Sell faster' }) });
      await server.pollOnce({ answer: server.listed({ tagline: 'Sell faster' }) });
      const polls = await server.pollsOf('acme-crm');

      const response = await server.get('/api/competitors/acme-crm/current');

      expect(response.status).toBe(200);
      expect(CurrentListingSchema.parse(await response.json())).toMatchObject({
        listing: { tagline: 'Sell faster' },
        listedAt: polls[0]!.fetchedAt,
        since: { title: polls[2]!.fetchedAt, tagline: polls[1]!.fetchedAt, price: polls[2]!.fetchedAt },
        lastPoll: { outcome: 'LISTED', failure: null },
        notListed: null,
      });
    });

    it('Not listed now keeps the last listing and says since when', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ tagline: 'Sell more' }) });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });
      const polls = await server.pollsOf('acme-crm');

      const response = await server.get('/api/competitors/acme-crm/current');

      expect(response.status).toBe(200);
      expect(CurrentListingSchema.parse(await response.json())).toMatchObject({
        listing: { tagline: 'Sell more' },
        listedAt: polls[3]!.fetchedAt,
        lastPoll: { outcome: 'NOT_LISTED', failure: null },
        notListed: { since: polls[2]!.fetchedAt, polls: 3 },
      });
    });

    it('Current listing of an id not tracked', async () => {
      const response = await server.get('/api/competitors/acme-crm/current');

      await server.expectErrorBody(response, 404, 'NOT_FOUND');
    });
  });
});
