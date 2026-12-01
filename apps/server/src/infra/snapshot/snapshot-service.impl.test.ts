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

const aUnreadablePriceListing = (priceText: string): Listing => ({
  ...aListing(priceText, 0),
  price: { text: priceText, amount: null, currency: null, period: null },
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
    competitors.find.mockResolvedValueOnce({ id, createdAt: new Date('2026-12-01T09:00:00.000Z') });
  }

  describe('list', () => {
    it('refuses an id not tracked', async () => {
      competitors.find.mockResolvedValueOnce(null);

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
      expect(snapshots.findPrevious).not.toHaveBeenCalled();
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

    it('carries what was before a changed poll when it was not listed', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(1, { outcome: 'NOT_LISTED' }));
      states.findByIds.mockResolvedValueOnce([aState(6, aListing('$59/mo', 59))]);

      const [changed] = await service.list({ competitorId: 'acme-crm', changed: true });

      expect(changed?.previous).toEqual({ outcome: 'NOT_LISTED', listing: null });
    });

    it('passes the changed filter to the poll list', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([]);
      states.findByIds.mockResolvedValueOnce([]);

      await service.list({ competitorId: 'acme-crm', changed: true });

      expect(snapshots.list).toHaveBeenCalledWith({
        competitorId: 'acme-crm',
        before: undefined,
        changed: true,
        limit: 100,
      });
    });

    it('carries what was before a changed poll', async () => {
      track('acme-crm');
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);

      const [changed] = await service.list({ competitorId: 'acme-crm', changed: true });

      expect(snapshots.findPrevious).toHaveBeenCalledWith({ competitorId: 'acme-crm', beforeId: 2n });
      expect(states.findByIds).toHaveBeenCalledWith({ ids: [6, 5] });
      expect(changed?.previous).toEqual({ outcome: 'LISTED', listing: aListing('$49/mo', 49) });
    });
  });

  describe('prices', () => {
    it('refuses an id not tracked', async () => {
      competitors.find.mockResolvedValueOnce(null);

      await expect(service.prices({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('holds a point at the first poll and at each change of the price or of being listed', async () => {
      track('acme-crm');
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.list.mockResolvedValueOnce([
        aPoll(4, { stateId: 6, changed: true }),
        aPoll(5, { outcome: 'NOT_LISTED', changed: true }),
      ]);
      states.findByIds.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$49/mo', 49))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(snapshots.findFirst).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(snapshots.list).toHaveBeenCalledWith({ competitorId: 'acme-crm', changed: true, order: 'OLDEST' });
      expect(points.map((point) => [point.fetchedAt, point.price?.text ?? null])).toEqual([
        ['2026-12-01T10:01:00.000Z', '$39/mo'],
        ['2026-12-01T10:04:00.000Z', '$49/mo'],
        ['2026-12-01T10:05:00.000Z', null],
      ]);
    });

    it('holds no point for a new listing with the same price', async () => {
      track('acme-crm');
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      states.findByIds.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$39.00/mo', 39))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => [point.fetchedAt, point.price?.text])).toEqual([
        ['2026-12-01T10:01:00.000Z', '$39/mo'],
      ]);
    });

    it('holds a point when the period changes at the same amount', async () => {
      track('acme-crm');
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      states.findByIds.mockResolvedValueOnce([
        aState(5, aListing('$39/mo', 39)),
        aState(6, {
          ...aListing('$39/yr', 39),
          price: { text: '$39/yr', amount: 39, currency: 'USD', period: 'YEAR' },
        }),
      ]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text)).toEqual(['$39/mo', '$39/yr']);
    });

    it('holds a point when a listing comes back after not being listed', async () => {
      track('acme-crm');
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { outcome: 'NOT_LISTED' }));
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 5, changed: true })]);
      states.findByIds.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text ?? null)).toEqual([null, '$39/mo']);
    });

    it('compares an unreadable price as text', async () => {
      track('acme-crm');
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.list.mockResolvedValueOnce([
        aPoll(2, { stateId: 6, changed: true }),
        aPoll(3, { stateId: 7, changed: true }),
      ]);
      states.findByIds.mockResolvedValueOnce([
        aState(5, aUnreadablePriceListing('Contact sales')),
        aState(6, aUnreadablePriceListing('Contact sales')),
        aState(7, aUnreadablePriceListing('Contact us')),
      ]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text)).toEqual(['Contact sales', 'Contact us']);
    });

    it('answers no points for a competitor without a finished poll that is not failed', async () => {
      track('acme-crm');
      snapshots.findFirst.mockResolvedValueOnce(null);
      snapshots.list.mockResolvedValueOnce([]);
      states.findByIds.mockResolvedValueOnce([]);

      expect(await service.prices({ competitorId: 'acme-crm' })).toEqual([]);
    });
  });

  describe('current', () => {
    const acme = aState(5, { ...aListing('$39/mo', 39), tagline: 'Sell more' });
    const acmeFaster = aState(6, { ...aListing('$39/mo', 39), tagline: 'Sell faster' });
    const nothing = {
      listing: null,
      listedAt: null,
      since: { title: null, tagline: null, description: null, price: null },
    };

    it('refuses an id not tracked', async () => {
      competitors.find.mockResolvedValueOnce(null);

      await expect(service.current({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('gives each field the time of the poll that gave it its value', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(4, { stateId: 6 })]);
      snapshots.list.mockResolvedValueOnce([aPoll(3, { stateId: 6, changed: true })]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([acme, acmeFaster]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.list).toHaveBeenCalledWith({ competitorId: 'acme-crm', changed: true });
      expect(current).toEqual({
        listing: acmeFaster.listing,
        listedAt: '2026-12-01T10:04:00.000Z',
        since: {
          title: '2026-12-01T10:01:00.000Z',
          tagline: '2026-12-01T10:03:00.000Z',
          description: '2026-12-01T10:01:00.000Z',
          price: '2026-12-01T10:01:00.000Z',
        },
        lastPoll: { fetchedAt: '2026-12-01T10:04:00.000Z', outcome: 'LISTED', failure: null },
        notListed: null,
      });
    });

    it('keeps the time of a value across a delisting', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(4, { stateId: 5 })]);
      snapshots.list.mockResolvedValueOnce([
        aPoll(4, { stateId: 5, changed: true }),
        aPoll(3, { outcome: 'NOT_LISTED', changed: true }),
      ]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since.title).toBe('2026-12-01T10:01:00.000Z');
      expect(current.notListed).toBeNull();
    });

    it('starts the run of a value again when it was another value in between', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(4, { stateId: 5 })]);
      snapshots.list.mockResolvedValueOnce([
        aPoll(4, { stateId: 5, changed: true }),
        aPoll(3, { stateId: 6, changed: true }),
      ]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([acme, acmeFaster]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since.tagline).toBe('2026-12-01T10:04:00.000Z');
      expect(current.since.title).toBe('2026-12-01T10:01:00.000Z');
    });

    it('compares an unreadable price as text', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(3, { stateId: 6 })]);
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([
        aState(5, aUnreadablePriceListing('Contact sales')),
        aState(6, aUnreadablePriceListing('Contact us')),
      ]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since.price).toBe('2026-12-01T10:02:00.000Z');
    });

    it('says since when and for how many polls it is not listed, and keeps its last listing', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(5, { outcome: 'NOT_LISTED' })]);
      snapshots.list.mockResolvedValueOnce([aPoll(3, { outcome: 'NOT_LISTED', changed: true })]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(2, { stateId: 5 }));
      snapshots.countNotListed.mockResolvedValueOnce(3);
      states.findByIds.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.findPrevious).toHaveBeenCalledWith({ competitorId: 'acme-crm', beforeId: 3n });
      expect(snapshots.countNotListed).toHaveBeenCalledWith({ competitorId: 'acme-crm', fromId: 3n });
      expect(current).toMatchObject({
        listing: acme.listing,
        listedAt: '2026-12-01T10:02:00.000Z',
        since: { title: '2026-12-01T10:01:00.000Z' },
        lastPoll: { outcome: 'NOT_LISTED' },
        notListed: { since: '2026-12-01T10:03:00.000Z', polls: 3 },
      });
    });

    it('gives the reason of a failed last poll and the listing before it', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(3, { outcome: 'FAILED', failure: 'RATE_LIMITED' })]);
      snapshots.list.mockResolvedValueOnce([]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(2, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.findPrevious).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(current).toMatchObject({
        listing: acme.listing,
        listedAt: '2026-12-01T10:02:00.000Z',
        lastPoll: { fetchedAt: '2026-12-01T10:03:00.000Z', outcome: 'FAILED', failure: 'RATE_LIMITED' },
        notListed: null,
      });
    });

    it('says it is not listed when the last poll failed after not-listed polls, and gives the failure', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(4, { outcome: 'FAILED', failure: 'TIMEOUT' })]);
      snapshots.list.mockResolvedValueOnce([aPoll(2, { outcome: 'NOT_LISTED', changed: true })]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(3, { outcome: 'NOT_LISTED' }));
      snapshots.findPrevious.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      snapshots.countNotListed.mockResolvedValueOnce(2);
      states.findByIds.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toMatchObject({
        listing: acme.listing,
        listedAt: '2026-12-01T10:01:00.000Z',
        lastPoll: { fetchedAt: '2026-12-01T10:04:00.000Z', outcome: 'FAILED', failure: 'TIMEOUT' },
        notListed: { since: '2026-12-01T10:02:00.000Z', polls: 2 },
      });
    });

    it('keeps the time of the title and description when only the price amount changed', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(3, { stateId: 6 })]);
      snapshots.list.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { stateId: 5 }));
      states.findByIds.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$49/mo', 49))]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since).toEqual({
        title: '2026-12-01T10:01:00.000Z',
        tagline: '2026-12-01T10:01:00.000Z',
        description: '2026-12-01T10:01:00.000Z',
        price: '2026-12-01T10:02:00.000Z',
      });
    });

    it('has no listing when it was never listed, and counts its not-listed polls from the first', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(2, { outcome: 'NOT_LISTED' })]);
      snapshots.list.mockResolvedValueOnce([]);
      snapshots.findFirst.mockResolvedValueOnce(aPoll(1, { outcome: 'NOT_LISTED' }));
      snapshots.findPrevious.mockResolvedValueOnce(null);
      snapshots.countNotListed.mockResolvedValueOnce(2);
      states.findByIds.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({
        ...nothing,
        lastPoll: { fetchedAt: '2026-12-01T10:02:00.000Z', outcome: 'NOT_LISTED', failure: null },
        notListed: { since: '2026-12-01T10:01:00.000Z', polls: 2 },
      });
    });

    it('has nothing for a competitor without polls', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([]);
      snapshots.list.mockResolvedValueOnce([]);
      snapshots.findFirst.mockResolvedValueOnce(null);
      states.findByIds.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({ ...nothing, lastPoll: null, notListed: null });
    });

    it('has no listing when every poll failed', async () => {
      track('acme-crm');
      snapshots.findLast.mockResolvedValueOnce([aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' })]);
      snapshots.list.mockResolvedValueOnce([]);
      snapshots.findFirst.mockResolvedValueOnce(null);
      snapshots.findPrevious.mockResolvedValueOnce(null);
      states.findByIds.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({
        ...nothing,
        lastPoll: { fetchedAt: '2026-12-01T10:02:00.000Z', outcome: 'FAILED', failure: 'TIMEOUT' },
        notListed: null,
      });
    });
  });

  describe('lastPolls', () => {
    it('gives the newest finished poll of each competitor that has one', async () => {
      snapshots.findLast.mockResolvedValueOnce([aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' })]);

      const lastPolls = await service.lastPolls({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(snapshots.findLast).toHaveBeenCalledWith({ competitorIds: ['acme-crm', 'orbit-hr'] });
      expect(lastPolls).toEqual([
        {
          competitorId: 'acme-crm',
          lastPoll: { fetchedAt: '2026-12-01T10:02:00.000Z', outcome: 'FAILED', failure: 'TIMEOUT' },
        },
      ]);
    });
  });
});
