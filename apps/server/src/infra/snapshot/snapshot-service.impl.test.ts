import type { Listing } from '@competitor-pulse/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { ListingStateRecord, ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { SnapshotServiceImpl } from './snapshot-service.impl.js';

const aListing = (priceText: string, amount: number): Listing => ({
  title: 'Acme CRM',
  tagline: null,
  description: null,
  price: { text: priceText, amount, currency: 'USD', period: 'MONTH' },
});

const aState = (id: number, listing: Listing): ListingStateRecord => ({
  id,
  competitorId: 'acme-crm',
  hash: `hash-${id}`,
  listing,
});

/** Poll n finished at 10:0n. */
const aPoll = (n: number, overrides: Partial<SnapshotRecord> = {}): SnapshotRecord => ({
  id: BigInt(n),
  competitorId: 'acme-crm',
  status: 'POLLED',
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  fetchedAt: new Date(`2026-12-01T10:0${n}:00.000Z`),
  outcome: 'LISTED',
  failure: null,
  stateId: null,
  changed: false,
  ...overrides,
});

describe('SnapshotServiceImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  let service: SnapshotServiceImpl;

  beforeEach(() => {
    [competitors, snapshots, states].forEach((mock) => mockReset(mock));
    service = new SnapshotServiceImpl({ competitors, snapshots, states });
  });

  function track(id: string) {
    competitors.list.mockResolvedValueOnce([{ id, createdAt: new Date('2026-12-01T09:00:00.000Z') }]);
  }

  describe('list', () => {
    it('refuses an id not tracked', async () => {
      track('orbit-hr');

      await expect(service.list({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('asks for a page of 100 and carries the listing of a listed poll', async () => {
      track('acme-crm');
      const before = new Date('2026-12-01T11:00:00.000Z');
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.findByIds.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49))]);

      const page = await service.list({ competitorId: 'acme-crm', before });

      expect(snapshots.list).toHaveBeenCalledWith({ competitorId: 'acme-crm', before, changed: undefined, limit: 100 });
      expect(page).toEqual([
        {
          id: '2',
          fetchedAt: '2026-12-01T10:02:00.000Z',
          outcome: 'LISTED',
          changed: false,
          listing: aListing('$49/mo', 49),
          failure: null,
          previous: null,
        },
      ]);
    });

    it('carries the reason of a failed poll and no listing for a not-listed one', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([
        aPoll(3, { outcome: 'NOT_LISTED' }),
        aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' }),
      ]);
      states.findByIds.mockResolvedValueOnce([]);

      const page = await service.list({ competitorId: 'acme-crm' });

      expect(page.map(({ outcome, failure, listing }) => ({ outcome, failure, listing }))).toEqual([
        { outcome: 'NOT_LISTED', failure: null, listing: null },
        { outcome: 'FAILED', failure: 'TIMEOUT', listing: null },
      ]);
    });

    it('carries what was before a changed poll', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([
        aState(5, aListing('$49/mo', 49)),
        aState(6, aListing('$59/mo', 59)),
      ]);

      const [changed] = await service.list({ competitorId: 'acme-crm', changed: true });

      expect(snapshots.findPrevious).toHaveBeenCalledWith({ competitorId: 'acme-crm', beforeId: 2n });
      expect(changed?.previous).toEqual({ outcome: 'LISTED', listing: aListing('$49/mo', 49) });
    });
  });

  describe('prices', () => {
    it('refuses an id not tracked', async () => {
      track('orbit-hr');

      await expect(service.prices({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('holds a point at the first poll and at each change of the price or of being listed', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([
        aPoll(1, { stateId: 5 }),
        aPoll(2, { stateId: 5 }),
        aPoll(3, { outcome: 'FAILED', failure: 'TIMEOUT' }),
        aPoll(4, { stateId: 6 }),
        aPoll(5, { outcome: 'NOT_LISTED' }),
      ]);
      states.findByIds.mockResolvedValueOnce([
        aState(5, aListing('$39/mo', 39)),
        aState(6, aListing('$49/mo', 49)),
      ]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(snapshots.list).toHaveBeenCalledWith({ competitorId: 'acme-crm', order: 'OLDEST' });
      expect(points.map((point) => [point.fetchedAt, point.price?.text ?? null])).toEqual([
        ['2026-12-01T10:01:00.000Z', '$39/mo'],
        ['2026-12-01T10:04:00.000Z', '$49/mo'],
        ['2026-12-01T10:05:00.000Z', null],
      ]);
    });

    it('holds no point for a new listing with the same price', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([aPoll(1, { stateId: 5 }), aPoll(2, { stateId: 6, changed: true })]);
      states.findByIds.mockResolvedValueOnce([
        aState(5, aListing('$39/mo', 39)),
        aState(6, aListing('$39.00/mo', 39)),
      ]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points).toHaveLength(1);
    });
  });

  describe('lastPolls', () => {
    it('gives the newest finished poll of each competitor that has one', async () => {
      snapshots.findLast.mockResolvedValueOnce([aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' })]);

      const lastPolls = await service.lastPolls({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(lastPolls).toEqual([
        {
          competitorId: 'acme-crm',
          lastPoll: { fetchedAt: '2026-12-01T10:02:00.000Z', outcome: 'FAILED', failure: 'TIMEOUT' },
        },
      ]);
    });
  });
});
