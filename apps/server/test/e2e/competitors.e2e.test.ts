import { CompetitorListSchema, CompetitorSchema, ErrorBodySchema } from '@competitor-pulse/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPETITOR_SERVICE, type CompetitorService } from '../../src/domain/competitor/competitor-service.js';
import { ServerUnderTest } from './server-under-test.js';

describe('competitors', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(async () => {
    await server.emptyDatabase();
    server.resetPolling();
  });

  async function trackedCompetitors() {
    const response = await server.get('/api/competitors');
    expect(response.status).toBe(200);
    return CompetitorListSchema.parse(await response.json());
  }

  async function listedIds(): Promise<string[]> {
    return (await trackedCompetitors()).map((competitor) => competitor.id);
  }

  async function add(id: string): Promise<{ id: string; createdAt: string }> {
    return CompetitorSchema.parse(await (await server.post('/api/competitors', { id })).json());
  }

  describe('add', () => {
    it('Add a new id', async () => {
      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      expect(response.status).toBe(201);
      expect(CompetitorSchema.parse(await response.json()).id).toBe('acme-crm');
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('Add an id the source does not know', async () => {
      const response = await server.post('/api/competitors', { id: 'no-such-competitor' });

      expect(response.status).toBe(201);
      expect(server.listingSource.fetch).not.toHaveBeenCalled();
      expect(await listedIds()).toEqual(['no-such-competitor']);
    });

    it('Add an id tracked now', async () => {
      const first = await add('acme-crm');

      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      await server.expectErrorBody(response, 409, 'CONFLICT');
      expect(await trackedCompetitors()).toEqual([first]);
    });

    it('Two adds of one id at once', async () => {
      const responses = await Promise.all([
        server.post('/api/competitors', { id: 'acme-crm' }),
        server.post('/api/competitors', { id: 'acme-crm' }),
      ]);

      await server.expectOneRefused(responses, { accepted: 201, refused: 409, code: 'CONFLICT' });
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('Invalid id is refused', async () => {
      const response = await server.post('/api/competitors', { id: 'acme/crm' });

      expect(response.status).toBe(400);
      expect(ErrorBodySchema.parse(await response.json())).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { issues: [expect.objectContaining({ path: ['id'] })] },
      });
      expect(await listedIds()).toEqual([]);
    });

    it('A body that is not JSON is refused', async () => {
      const response = await server.postText('/api/competitors', '{"id": "acme-crm"');

      await server.expectErrorBody(response, 400, 'VALIDATION_FAILED');
      expect(await listedIds()).toEqual([]);
    });

    it('Surrounding spaces are stripped before the id is stored', async () => {
      const response = await server.post('/api/competitors', { id: '  acme-crm ' });

      expect(response.status).toBe(201);
      expect(await listedIds()).toEqual(['acme-crm']);
    });
  });

  describe('list', () => {
    it('An unexpected failure answers 500 INTERNAL without its own message', async () => {
      const competitors = server.provider<CompetitorService>(COMPETITOR_SERVICE);
      vi.spyOn(competitors, 'list').mockRejectedValueOnce(new Error('connection to db-7.internal:5432 refused'));

      const response = await server.get('/api/competitors');

      expect(response.status).toBe(500);
      expect(ErrorBodySchema.parse(await response.json())).toEqual({
        code: 'INTERNAL',
        message: 'Internal server error',
        details: {},
      });
    });

    it('List sorted by id', async () => {
      await server.post('/api/competitors', { id: 'orbit-hr' });
      await server.post('/api/competitors', { id: 'acme-crm' });
      await server.post('/api/competitors', { id: 'north-analytics' });

      expect(await listedIds()).toEqual(['acme-crm', 'north-analytics', 'orbit-hr']);
    });

    it('Removed competitors are not listed', async () => {
      await server.post('/api/competitors', { id: 'acme-crm' });
      await server.post('/api/competitors', { id: 'ferry-pay' });

      await server.delete('/api/competitors/ferry-pay');

      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('Empty list', async () => {
      const response = await server.get('/api/competitors');

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([]);
    });

    it('The last poll of each competitor', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      await server.pollOnce({ answer: { kind: 'FAILED', failure: 'TIMEOUT' } });
      await server.track('orbit-hr');

      const competitors = await trackedCompetitors();

      expect(competitors.map((competitor) => competitor.lastPoll)).toEqual([
        { fetchedAt: expect.any(String), outcome: 'FAILED', failure: 'TIMEOUT' },
        null,
      ]);
    });

    it('A code change in the list', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });
      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      const [acme] = await trackedCompetitors();

      expect(acme?.lastChange).toMatchObject({
        summary: 'Price changed from $49/mo to $59/mo.',
        summarySource: 'CODE',
        summaryStatus: 'DONE',
        changes: ['PRICE_CHANGED'],
      });
    });
  });

  describe('remove', () => {
    it('Remove a tracked id', async () => {
      await server.post('/api/competitors', { id: 'acme-crm' });

      const response = await server.delete('/api/competitors/acme-crm');

      expect(response.status).toBe(204);
      expect(await listedIds()).toEqual([]);
    });

    it('Remove an id not tracked: never added', async () => {
      const response = await server.delete('/api/competitors/acme-crm');

      await server.expectErrorBody(response, 404, 'NOT_FOUND');
    });

    it('Two removes of one id at once', async () => {
      await server.post('/api/competitors', { id: 'acme-crm' });

      const responses = await Promise.all([
        server.delete('/api/competitors/acme-crm'),
        server.delete('/api/competitors/acme-crm'),
      ]);

      await server.expectOneRefused(responses, { accepted: 204, refused: 404, code: 'NOT_FOUND' });
    });

    it('Remove an id with special characters', async () => {
      await add('Acme CRM_2.0');

      const response = await server.delete(`/api/competitors/${encodeURIComponent('Acme CRM_2.0')}`);

      expect(response.status).toBe(204);
      expect(await listedIds()).toEqual([]);
    });
  });

  describe('add a removed competitor again', () => {
    it('Add a removed id again', async () => {
      const first = await add('acme-crm');
      await server.delete('/api/competitors/acme-crm');

      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      expect(response.status).toBe(201);
      expect(CompetitorSchema.parse(await response.json())).toEqual(first);
      expect(await trackedCompetitors()).toEqual([first]);
    });

    it('Two adds of a removed id at once', async () => {
      const first = await add('acme-crm');
      await server.delete('/api/competitors/acme-crm');

      const responses = await Promise.all([
        server.post('/api/competitors', { id: 'acme-crm' }),
        server.post('/api/competitors', { id: 'acme-crm' }),
      ]);

      await server.expectOneRefused(responses, { accepted: 201, refused: 409, code: 'CONFLICT' });
      expect(await trackedCompetitors()).toEqual([first]);
    });
  });
});
