import { CompetitorListSchema, CompetitorSchema, ErrorBodySchema } from '@competitor-pulse/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../src/domain/snapshot/snapshot-repository.js';
import { ServerUnderTest } from './server-under-test.js';

describe('competitors', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(() => server.emptyDatabase());

  async function listedIds(): Promise<string[]> {
    const response = await server.get('/api/competitors');
    expect(response.status).toBe(200);
    return CompetitorListSchema.parse(await response.json()).map((competitor) => competitor.id);
  }

  async function listed() {
    return CompetitorListSchema.parse(await (await server.get('/api/competitors')).json());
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

    // The server under test has a listing source that nobody listens on.
    it('Add an id the source does not know', async () => {
      const response = await server.post('/api/competitors', { id: 'no-such-competitor' });

      expect(response.status).toBe(201);
      expect(await listedIds()).toEqual(['no-such-competitor']);
    });

    it('Add an id tracked now', async () => {
      const first = await add('acme-crm');

      const response = await server.post('/api/competitors', { id: 'acme-crm' });

      await server.expectErrorBody(response, 409, 'CONFLICT');
      expect(await listed()).toEqual([first]);
    });

    it('Two adds of one id at once', async () => {
      const responses = await Promise.all([
        server.post('/api/competitors', { id: 'acme-crm' }),
        server.post('/api/competitors', { id: 'acme-crm' }),
      ]);

      const statuses = responses.map((response) => response.status).sort();
      expect(statuses).toEqual([201, 409]);
      await server.expectErrorBody(responses.find((response) => response.status === 409)!, 409, 'CONFLICT');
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

    it('The last poll of each competitor', async () => {
      await server.track('acme-crm');
      await server.track('orbit-hr');
      const snapshots = server.provider<SnapshotRepository>(SNAPSHOT_REPOSITORY);
      const older = await snapshots.add({ competitorId: 'acme-crm' });
      await snapshots.finish({
        id: older.id,
        fetchedAt: new Date('2026-12-01T10:00:00.000Z'),
        outcome: 'NOT_LISTED',
        failure: null,
        stateId: null,
        changed: false,
      });
      const newer = await snapshots.add({ competitorId: 'acme-crm' });
      await snapshots.finish({
        id: newer.id,
        fetchedAt: new Date('2026-12-01T10:15:00.000Z'),
        outcome: 'FAILED',
        failure: 'TIMEOUT',
        stateId: null,
        changed: false,
      });

      const competitors = await listed();

      expect(competitors.map((competitor) => competitor.lastPoll)).toEqual([
        { fetchedAt: '2026-12-01T10:15:00.000Z', outcome: 'FAILED', failure: 'TIMEOUT' },
        null,
      ]);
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

      const statuses = responses.map((response) => response.status).sort();
      expect(statuses).toEqual([204, 404]);
      await server.expectErrorBody(responses.find((response) => response.status === 404)!, 404, 'NOT_FOUND');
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
      expect(await listed()).toEqual([first]);
    });

    it('two adds of a removed id at once bring it back once', async () => {
      const first = await add('acme-crm');
      await server.delete('/api/competitors/acme-crm');

      const responses = await Promise.all([
        server.post('/api/competitors', { id: 'acme-crm' }),
        server.post('/api/competitors', { id: 'acme-crm' }),
      ]);

      const statuses = responses.map((response) => response.status).sort();
      expect(statuses).toEqual([201, 409]);
      await server.expectErrorBody(responses.find((response) => response.status === 409)!, 409, 'CONFLICT');
      expect(await listed()).toEqual([first]);
    });
  });
});
