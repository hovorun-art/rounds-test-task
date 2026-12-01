import { CompetitorListSchema, CompetitorSchema } from '@competitor-pulse/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServerUnderTest } from './server-under-test.js';

describe('competitors', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(() => server.emptyDatabase());

  afterEach(() => vi.useRealTimers());

  async function listedIds(): Promise<string[]> {
    const response = await server.get('/api/competitors');
    expect(response.status).toBe(200);
    return CompetitorListSchema.parse(await response.json()).map((competitor) => competitor.id);
  }

  async function listed(): Promise<{ id: string; addedAt: string }[]> {
    return CompetitorListSchema.parse(await (await server.get('/api/competitors')).json());
  }

  /** The server runs in this process, so a faked Date is the time it stamps. */
  function setNow(iso: string): void {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
  }

  describe('add', () => {
    it('Add a new id', async () => {
      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      expect(response.status).toBe(201);
      expect(CompetitorSchema.parse(await response.json()).id).toBe('acme-crm');
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    // The server under test has a listing source that nobody listens on.
    it('Add an id the source does not know', async () => {
      const response = await server.post('/api/competitors', { id: 'no-such-competitor' });

      expect(response.status).toBe(201);
      expect(await listedIds()).toEqual(['no-such-competitor']);
    });

    it('Add an id tracked now', async () => {
      setNow('2026-12-01T10:00:00.000Z');
      await server.post('/api/competitors', { id: 'acme-crm' });
      setNow('2026-12-01T11:00:00.000Z');

      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      await server.expectErrorBody(response, 409, 'CONFLICT');
      expect(await listed()).toEqual([{ id: 'acme-crm', addedAt: '2026-12-01T10:00:00.000Z' }]);
    });

    it('Two adds of one id at once', async () => {
      const responses = await Promise.all([
        server.post('/api/competitors', { id: 'acme-crm' }),
        server.post('/api/competitors', { id: 'acme-crm' }),
      ]);

      const [loser] = responses.filter((response) => response.status !== 201);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
      await server.expectErrorBody(loser!, 409, 'CONFLICT');
      expect(await listedIds()).toEqual(['acme-crm']);
    });

    it('Invalid id is refused at the edge', async () => {
      const response = await server.post('/api/competitors', { id: 'acme/crm' });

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

    it('Remove an id not tracked: already removed', async () => {
      await server.post('/api/competitors', { id: 'acme-crm' });
      await server.delete('/api/competitors/acme-crm');

      const response = await server.delete('/api/competitors/acme-crm');

      await server.expectErrorBody(response, 404, 'NOT_FOUND');
    });

    it('Two removes of one id at once', async () => {
      await server.post('/api/competitors', { id: 'acme-crm' });

      const responses = await Promise.all([
        server.delete('/api/competitors/acme-crm'),
        server.delete('/api/competitors/acme-crm'),
      ]);

      const [loser] = responses.filter((response) => response.status !== 204);
      expect(responses.map((response) => response.status).sort()).toEqual([204, 404]);
      await server.expectErrorBody(loser!, 404, 'NOT_FOUND');
    });

    it('Remove an id with special characters', async () => {
      await server.post('/api/competitors', { id: 'Acme CRM_2.0' });

      const response = await server.delete(`/api/competitors/${encodeURIComponent('Acme CRM_2.0')}`);

      expect(response.status).toBe(204);
      expect(await listedIds()).toEqual([]);
    });

    it('Add a removed id again', async () => {
      setNow('2026-12-01T10:00:00.000Z');
      await server.post('/api/competitors', { id: 'acme-crm' });
      await server.delete('/api/competitors/acme-crm');
      setNow('2026-12-02T09:00:00.000Z');

      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      expect(response.status).toBe(201);
      expect(await listed()).toEqual([{ id: 'acme-crm', addedAt: '2026-12-02T09:00:00.000Z' }]);
    });
  });
});
