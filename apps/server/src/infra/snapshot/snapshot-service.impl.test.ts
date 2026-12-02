import type { Listing } from '@competitor-pulse/contracts';
import type { Clock } from '@competitor-pulse/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { ListingStateRecord, ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { ClassifyChangeClassifierRequest, ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeHistory } from '../../domain/summary/change-history.js';
import type { ChangeSummaryRecord, ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';
import { SnapshotServiceImpl } from './snapshot-service.impl.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const RETENTION_DAYS = 90;
/** The oldest start of a poll still kept. */
const KEPT_SINCE = new Date('2026-09-03T12:00:00.000Z');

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

const aSummaryRow = (snapshotId: number, overrides: Partial<ChangeSummaryRecord> = {}): ChangeSummaryRecord => ({
  id: snapshotId,
  snapshotId: BigInt(snapshotId),
  snapshotCreatedAt: new Date('2026-12-01T10:00:00.000Z'),
  source: 'LLM',
  status: 'PENDING',
  text: null,
  attempts: 0,
  nextAttemptAt: new Date('2026-12-01T10:00:00.000Z'),
  ...overrides,
});

/** What the change history gives for a change: only the classifier input matters to the service. */
const aContext = (classify: ClassifyChangeClassifierRequest) => ({ listing: classify.listing, before: null, classify });

describe('SnapshotServiceImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  const summaries = mockDeep<ChangeSummaryRepository>();
  const classifier = mockDeep<ChangeClassifier>();
  const history = mockDeep<ChangeHistory>();
  const clock = mockDeep<Clock>();
  let service: SnapshotServiceImpl;

  beforeEach(() => {
    [competitors, snapshots, states, summaries, classifier, history, clock].forEach((mock) => mockReset(mock));
    clock.now.mockReturnValue(NOW);
    service = new SnapshotServiceImpl(
      { competitors, snapshots, states, summaries, classifier, history, clock },
      { retentionDays: RETENTION_DAYS },
    );
  });

  function track(id: string) {
    competitors.find.mockResolvedValueOnce([{ id, createdAt: new Date('2026-12-01T09:00:00.000Z') }]);
  }

  describe('list', () => {
    it('refuses an id not tracked', async () => {
      competitors.find.mockResolvedValueOnce([]);

      await expect(service.list({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('asks for a page of 100 and carries the listing of a listed poll', async () => {
      track('acme-crm');
      const before = new Date('2026-12-01T11:00:00.000Z');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49))]);

      const page = await service.list({ competitorId: 'acme-crm', before });

      expect(snapshots.find).toHaveBeenCalledWith({
        where: {
          competitorId: 'acme-crm',
          status: 'POLLED',
          createdAt: { gte: KEPT_SINCE, lt: before },
          fetchedAt: { lt: before },
        },
        order: { by: 'fetchedAt', direction: 'desc' },
        limit: 100,
      });
      expect(snapshots.find).toHaveBeenCalledTimes(1);
      expect(page).toEqual([
        {
          id: '2',
          fetchedAt: '2026-12-01T10:02:00.000Z',
          outcome: 'LISTED',
          changed: false,
          listing: aListing('$49/mo', 49),
          failure: null,
          previous: null,
          summary: null,
          summaryStatus: null,
          changes: null,
        },
      ]);
    });

    it('carries the reason of a failed poll and no listing for a not-listed one', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([
        aPoll(3, { outcome: 'NOT_LISTED' }),
        aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' }),
      ]);
      states.find.mockResolvedValueOnce([]);

      const page = await service.list({ competitorId: 'acme-crm' });

      expect(
        page.map(({ outcome, failure, listing }) => ({
          outcome,
          failure,
          listing,
        })),
      ).toEqual([
        { outcome: 'NOT_LISTED', failure: null, listing: null },
        { outcome: 'FAILED', failure: 'TIMEOUT', listing: null },
      ]);
    });

    it('carries what was before a changed poll when it was not listed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { outcome: 'NOT_LISTED' })]);
      states.find.mockResolvedValueOnce([aState(6, aListing('$59/mo', 59))]);

      const [changed] = await service.list({
        competitorId: 'acme-crm',
        changed: true,
      });

      expect(changed?.previous).toEqual({
        outcome: 'NOT_LISTED',
        listing: null,
      });
    });

    it('passes the changed filter to the poll list', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([]);
      states.find.mockResolvedValueOnce([]);

      await service.list({ competitorId: 'acme-crm', changed: true });

      expect(snapshots.find).toHaveBeenCalledWith({
        where: { competitorId: 'acme-crm', status: 'POLLED', changed: true, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'fetchedAt', direction: 'desc' },
        limit: 100,
      });
    });

    it('carries what was before a changed poll', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);

      const [changed] = await service.list({
        competitorId: 'acme-crm',
        changed: true,
      });

      expect(snapshots.find).toHaveBeenNthCalledWith(2, {
        where: { competitorId: 'acme-crm', status: 'POLLED', changed: true, id: { lt: 2n }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(snapshots.find).toHaveBeenNthCalledWith(3, {
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: { not: 'FAILED' }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'asc' },
        limit: 1,
      });
      expect(states.find).toHaveBeenCalledWith({
        where: { id: { in: [6, 5] } },
      });
      expect(changed?.previous).toEqual({
        outcome: 'LISTED',
        listing: aListing('$49/mo', 49),
      });
    });

    it('reads what was before every changed poll of a page in one query', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([
        aPoll(6, { outcome: 'NOT_LISTED', changed: true }),
        aPoll(5, { stateId: 8 }),
        aPoll(4, { stateId: 8, changed: true }),
        aPoll(3, { outcome: 'FAILED', failure: 'TIMEOUT' }),
        aPoll(2, { stateId: 7, changed: true }),
      ]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { outcome: 'NOT_LISTED', changed: true })]);
      summaries.find.mockResolvedValueOnce([]);
      states.find.mockResolvedValueOnce([aState(7, aListing('$49/mo', 49)), aState(8, aListing('$59/mo', 59))]);

      const page = await service.list({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenCalledTimes(2);
      expect(states.find).toHaveBeenCalledTimes(1);
      expect(states.find).toHaveBeenCalledWith({ where: { id: { in: [8, 7] } } });
      expect(snapshots.find).toHaveBeenNthCalledWith(2, {
        where: { competitorId: 'acme-crm', status: 'POLLED', changed: true, id: { lt: 2n }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(page.map((poll) => [poll.id, poll.previous])).toEqual([
        ['6', { outcome: 'LISTED', listing: aListing('$59/mo', 59) }],
        ['5', null],
        ['4', { outcome: 'LISTED', listing: aListing('$49/mo', 49) }],
        ['3', null],
        ['2', { outcome: 'NOT_LISTED', listing: null }],
      ]);
    });
  });

  describe('summary state of a changed poll', () => {
    /** Poll 2 changed the listing of state 5 into state 6; poll 1 is the first poll. */
    const aChangedPage = (row: ChangeSummaryRecord | null) => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      summaries.find.mockResolvedValueOnce(row ? [row] : []);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);
    };

    it('A changed poll carries its summary state', async () => {
      aChangedPage(aSummaryRow(2, { status: 'PENDING' }));

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(summaries.find).toHaveBeenCalledWith({ where: { snapshotId: { in: [2n] } } });
      expect(poll).toMatchObject({ summary: null, summaryStatus: 'PENDING', changes: null });
    });

    it('An LLM summary', async () => {
      aChangedPage(aSummaryRow(2, { status: 'DONE', text: 'The tagline now promises faster setup.' }));

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({
        summary: 'The tagline now promises faster setup.',
        summaryStatus: 'DONE',
        changes: null,
      });
    });

    it('A code summary', async () => {
      aChangedPage(aSummaryRow(2, { source: 'RULE', status: 'DONE' }));
      const classify = {
        listing: aListing('$59/mo', 59),
        previous: { outcome: 'LISTED' as const, listing: aListing('$49/mo', 49) },
        lastListed: aListing('$49/mo', 49),
        earlier: [aListing('$49/mo', 49)],
      };
      history.read.mockResolvedValueOnce(new Map([[2n, aContext(classify)]]));
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['RENAMED', 'PRICE_CHANGED'] });

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(history.read).toHaveBeenCalledWith({
        changes: [{ snapshot: aPoll(2, { stateId: 6, changed: true }), stateId: 6 }],
      });
      expect(classifier.classify).toHaveBeenCalledWith(classify);
      expect(poll).toMatchObject({ summary: null, summaryStatus: 'DONE', changes: ['RENAMED', 'PRICE_CHANGED'] });
    });

    it('reads the history of every code summary of a page at once and of no other', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { stateId: 6, changed: true }),
        aPoll(3, { stateId: 5, changed: true }),
        aPoll(2, { stateId: 5, changed: true }),
      ]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(4, { source: 'RULE', status: 'DONE' }),
        aSummaryRow(3, { source: 'LLM', status: 'DONE', text: 'Cheaper.' }),
        aSummaryRow(2, { source: 'RULE', status: 'DONE' }),
      ]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);
      const classify = { listing: null, previous: null, lastListed: null, earlier: [] };
      history.read.mockResolvedValueOnce(new Map([[4n, aContext(classify)], [2n, aContext(classify)]]));
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['RENAMED'] });

      const page = await service.list({ competitorId: 'acme-crm' });

      expect(history.read).toHaveBeenCalledTimes(1);
      expect(history.read).toHaveBeenCalledWith({
        changes: [
          { snapshot: aPoll(4, { stateId: 6, changed: true }), stateId: 6 },
          { snapshot: aPoll(2, { stateId: 5, changed: true }), stateId: 5 },
        ],
      });
      expect(page.map((poll) => poll.changes)).toEqual([['PRICE_CHANGED'], null, ['RENAMED']]);
    });

    it.each(['UNUSABLE', 'UNAVAILABLE', 'CAP_REACHED'] as const)('No summary and why: %s', async (status) => {
      aChangedPage(aSummaryRow(2, { status }));

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({ summary: null, summaryStatus: status, changes: null });
    });

    it('An unchanged poll has no summary state', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49))]);

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(summaries.find).not.toHaveBeenCalled();
      expect(poll).toMatchObject({ summary: null, summaryStatus: null, changes: null });
    });
  });

  describe('prices', () => {
    it('refuses an id not tracked', async () => {
      competitors.find.mockResolvedValueOnce([]);

      await expect(service.prices({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('holds a point at the first poll and at each change of the price or of being listed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { stateId: 6, changed: true }),
        aPoll(5, { outcome: 'NOT_LISTED', changed: true }),
      ]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$49/mo', 49))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenNthCalledWith(1, {
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: { not: 'FAILED' }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'asc' },
        limit: 1,
      });
      expect(snapshots.find).toHaveBeenNthCalledWith(2, {
        where: { competitorId: 'acme-crm', status: 'POLLED', changed: true, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'fetchedAt', direction: 'asc' },
      });
      expect(points.map((point) => [point.fetchedAt, point.price?.text ?? null])).toEqual([
        ['2026-12-01T10:01:00.000Z', '$39/mo'],
        ['2026-12-01T10:04:00.000Z', '$49/mo'],
        ['2026-12-01T10:05:00.000Z', null],
      ]);
    });

    it('holds no point for a new listing with the same price', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$39.00/mo', 39))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => [point.fetchedAt, point.price?.text])).toEqual([
        ['2026-12-01T10:01:00.000Z', '$39/mo'],
      ]);
    });

    it('holds a point when the period changes at the same amount', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      states.find.mockResolvedValueOnce([
        aState(5, aListing('$39/mo', 39)),
        aState(6, {
          ...aListing('$39/yr', 39),
          price: {
            text: '$39/yr',
            amount: 39,
            currency: 'USD',
            period: 'YEAR',
          },
        }),
      ]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text)).toEqual(['$39/mo', '$39/yr']);
    });

    it('holds a point when a listing comes back after not being listed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(1, { outcome: 'NOT_LISTED' })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5, changed: true })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text ?? null)).toEqual([null, '$39/mo']);
    });

    it('compares an unreadable price as text', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([
        aPoll(2, { stateId: 6, changed: true }),
        aPoll(3, { stateId: 7, changed: true }),
      ]);
      states.find.mockResolvedValueOnce([
        aState(5, aUnreadablePriceListing('Contact sales')),
        aState(6, aUnreadablePriceListing('Contact sales')),
        aState(7, aUnreadablePriceListing('Contact us')),
      ]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text)).toEqual(['Contact sales', 'Contact us']);
    });

    it('answers no points for a competitor without a finished poll that is not failed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      states.find.mockResolvedValueOnce([]);

      expect(await service.prices({ competitorId: 'acme-crm' })).toEqual([]);
    });
  });

  describe('current', () => {
    const acme = aState(5, { ...aListing('$39/mo', 39), tagline: 'Sell more' });
    const acmeFaster = aState(6, {
      ...aListing('$39/mo', 39),
      tagline: 'Sell faster',
    });
    const nothing = {
      listing: null,
      listedAt: null,
      since: { title: null, tagline: null, description: null, price: null },
    };

    it('refuses an id not tracked', async () => {
      competitors.find.mockResolvedValueOnce([]);

      await expect(service.current({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('gives each field the time of the poll that gave it its value', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 6 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(3, { stateId: 6, changed: true })]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme, acmeFaster]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenNthCalledWith(1, {
        where: { competitorId: 'acme-crm', status: 'POLLED', createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(snapshots.find).toHaveBeenNthCalledWith(2, {
        where: { competitorId: 'acme-crm', status: 'POLLED', changed: true, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'fetchedAt', direction: 'desc' },
      });
      expect(snapshots.find).toHaveBeenNthCalledWith(3, {
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: { not: 'FAILED' }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'asc' },
        limit: 1,
      });
      expect(current).toEqual({
        listing: acmeFaster.listing,
        listedAt: '2026-12-01T10:04:00.000Z',
        since: {
          title: '2026-12-01T10:01:00.000Z',
          tagline: '2026-12-01T10:03:00.000Z',
          description: '2026-12-01T10:01:00.000Z',
          price: '2026-12-01T10:01:00.000Z',
        },
        lastPoll: {
          fetchedAt: '2026-12-01T10:04:00.000Z',
          outcome: 'LISTED',
          failure: null,
        },
        notListed: null,
      });
    });

    it('keeps the time of a value across a delisting', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { stateId: 5, changed: true }),
        aPoll(3, { outcome: 'NOT_LISTED', changed: true }),
      ]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since.title).toBe('2026-12-01T10:01:00.000Z');
      expect(current.notListed).toBeNull();
    });

    it('starts the run of a value again when it was another value in between', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { stateId: 5, changed: true }),
        aPoll(3, { stateId: 6, changed: true }),
      ]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme, acmeFaster]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since.tagline).toBe('2026-12-01T10:04:00.000Z');
      expect(current.since.title).toBe('2026-12-01T10:01:00.000Z');
    });

    it('compares an unreadable price as text', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(3, { stateId: 6 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([
        aState(5, aUnreadablePriceListing('Contact sales')),
        aState(6, aUnreadablePriceListing('Contact us')),
      ]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current.since.price).toBe('2026-12-01T10:02:00.000Z');
    });

    it('says since when and for how many polls it is not listed, and keeps its last listing', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(5, { outcome: 'NOT_LISTED' })]);
      snapshots.find.mockResolvedValueOnce([aPoll(3, { outcome: 'NOT_LISTED', changed: true })]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      snapshots.count.mockResolvedValueOnce(3);
      states.find.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenNthCalledWith(4, {
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: { not: 'FAILED' }, id: { lt: 3n }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(snapshots.count).toHaveBeenCalledWith({
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: 'NOT_LISTED', id: { gte: 3n }, createdAt: { gte: KEPT_SINCE } },
      });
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
      snapshots.find.mockResolvedValueOnce([aPoll(3, { outcome: 'FAILED', failure: 'RATE_LIMITED' })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenNthCalledWith(4, {
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: { not: 'FAILED' }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(current).toMatchObject({
        listing: acme.listing,
        listedAt: '2026-12-01T10:02:00.000Z',
        lastPoll: {
          fetchedAt: '2026-12-01T10:03:00.000Z',
          outcome: 'FAILED',
          failure: 'RATE_LIMITED',
        },
        notListed: null,
      });
    });

    it('says it is not listed when the last poll failed after not-listed polls, and gives the failure', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(4, { outcome: 'FAILED', failure: 'TIMEOUT' })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { outcome: 'NOT_LISTED', changed: true })]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(3, { outcome: 'NOT_LISTED' })]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.count.mockResolvedValueOnce(2);
      states.find.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toMatchObject({
        listing: acme.listing,
        listedAt: '2026-12-01T10:01:00.000Z',
        lastPoll: {
          fetchedAt: '2026-12-01T10:04:00.000Z',
          outcome: 'FAILED',
          failure: 'TIMEOUT',
        },
        notListed: { since: '2026-12-01T10:02:00.000Z', polls: 2 },
      });
    });

    it('keeps the time of the title and description when only the price amount changed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(3, { stateId: 6 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$49/mo', 49))]);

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
      snapshots.find.mockResolvedValueOnce([aPoll(2, { outcome: 'NOT_LISTED' })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { outcome: 'NOT_LISTED' })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.count.mockResolvedValueOnce(2);
      states.find.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({
        ...nothing,
        lastPoll: {
          fetchedAt: '2026-12-01T10:02:00.000Z',
          outcome: 'NOT_LISTED',
          failure: null,
        },
        notListed: { since: '2026-12-01T10:01:00.000Z', polls: 2 },
      });
    });

    it('has nothing for a competitor without polls', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      states.find.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({ ...nothing, lastPoll: null, notListed: null });
    });

    it('has no listing when every poll failed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      states.find.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({
        ...nothing,
        lastPoll: {
          fetchedAt: '2026-12-01T10:02:00.000Z',
          outcome: 'FAILED',
          failure: 'TIMEOUT',
        },
        notListed: null,
      });
    });
  });

  describe('history of the kept polls only', () => {
    const acme = aState(5, aListing('$39/mo', 39));
    const acmeDearer = aState(6, aListing('$49/mo', 49));

    it('Expired polls are not listed', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(3, { stateId: 5 }), aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme]);

      const page = await service.list({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ createdAt: { gte: KEPT_SINCE } }) }),
      );
      expect(page.map((poll) => poll.id)).toEqual(['3', '2']);
    });

    it('Since starts at the oldest kept poll', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(snapshots.find).toHaveBeenNthCalledWith(3, {
        where: { competitorId: 'acme-crm', status: 'POLLED', outcome: { not: 'FAILED' }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'asc' },
        limit: 1,
      });
      expect(current.since.title).toBe('2026-12-01T10:02:00.000Z');
    });

    it('Price history starts at the oldest kept poll', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 6, changed: true })]);
      states.find.mockResolvedValueOnce([acme, acmeDearer]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.fetchedAt)).toEqual(['2026-12-01T10:02:00.000Z', '2026-12-01T10:04:00.000Z']);
      expect(snapshots.find).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: expect.objectContaining({ createdAt: { gte: KEPT_SINCE } }) }));
    });

    it('Previous across a long gap', async () => {
      track('acme-crm');
      snapshots.find.mockResolvedValueOnce([aPoll(9, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([acme, acmeDearer]);

      const [changed] = await service.list({ competitorId: 'acme-crm', changed: true });

      expect(snapshots.find).toHaveBeenNthCalledWith(2, {
        where: { competitorId: 'acme-crm', status: 'POLLED', changed: true, id: { lt: 9n }, createdAt: { gte: KEPT_SINCE } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(changed?.previous?.listing).toEqual(acme.listing);
    });
  });

  describe('lastPolls', () => {
    it('gives nothing for no competitors, without reading polls', async () => {
      const lastPolls = await service.lastPolls({ competitorIds: [] });

      expect(lastPolls).toEqual([]);
      expect(snapshots.find).not.toHaveBeenCalled();
    });

    it('gives the newest finished poll of each competitor that has one', async () => {
      snapshots.find.mockResolvedValueOnce([aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' })]);

      const lastPolls = await service.lastPolls({
        competitorIds: ['acme-crm', 'orbit-hr'],
      });

      expect(snapshots.find).toHaveBeenCalledTimes(1);
      expect(snapshots.find).toHaveBeenCalledWith({
        where: { competitorId: { in: ['acme-crm', 'orbit-hr'] }, status: 'POLLED', createdAt: { gte: KEPT_SINCE } },
        newestPerCompetitor: true,
        limit: 1,
      });
      expect(lastPolls).toEqual([
        {
          competitorId: 'acme-crm',
          lastPoll: {
            fetchedAt: '2026-12-01T10:02:00.000Z',
            outcome: 'FAILED',
            failure: 'TIMEOUT',
          },
        },
      ]);
    });
  });

  describe('lastChanges', () => {
    it('gives nothing for no competitors, without reading polls', async () => {
      const lastChanges = await service.lastChanges({ competitorIds: [] });

      expect(lastChanges).toEqual([]);
      expect(snapshots.find).not.toHaveBeenCalled();
    });

    it('gives the newest changed poll of each competitor with its LLM summary', async () => {
      snapshots.find.mockResolvedValueOnce([aPoll(4, { changed: true })]);
      summaries.find.mockResolvedValueOnce([aSummaryRow(4, { status: 'DONE', text: 'Faster setup.' })]);

      const lastChanges = await service.lastChanges({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(snapshots.find).toHaveBeenCalledWith({
        where: { competitorId: { in: ['acme-crm', 'orbit-hr'] }, status: 'POLLED', changed: true, createdAt: { gte: KEPT_SINCE } },
        newestPerCompetitor: true,
        limit: 1,
      });
      expect(summaries.find).toHaveBeenCalledWith({ where: { snapshotId: { in: [4n] } } });
      expect(lastChanges).toEqual([
        {
          competitorId: 'acme-crm',
          lastChange: {
            fetchedAt: '2026-12-01T10:04:00.000Z',
            summary: 'Faster setup.',
            summaryStatus: 'DONE',
            changes: null,
          },
        },
      ]);
    });

    it('works out the kinds of a code summary from the history of its change', async () => {
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([aSummaryRow(4, { source: 'RULE', status: 'DONE' })]);
      const classify = {
        listing: aListing('$59/mo', 59),
        previous: { outcome: 'LISTED' as const, listing: aListing('$49/mo', 49) },
        lastListed: aListing('$49/mo', 49),
        earlier: [aListing('$49/mo', 49)],
      };
      history.read.mockResolvedValueOnce(new Map([[4n, aContext(classify)]]));
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['PRICE_CHANGED'] });

      const [last] = await service.lastChanges({ competitorIds: ['acme-crm'] });

      expect(snapshots.find).toHaveBeenCalledTimes(1);
      expect(history.read).toHaveBeenCalledWith({
        changes: [{ snapshot: aPoll(4, { stateId: 6, changed: true }), stateId: 6 }],
      });
      expect(classifier.classify).toHaveBeenCalledWith(classify);
      expect(last?.lastChange).toMatchObject({ summary: null, summaryStatus: 'DONE', changes: ['PRICE_CHANGED'] });
    });

    it('reads the history only for the change written by code, whatever the competitor', async () => {
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { changed: true }),
        aPoll(5, { competitorId: 'orbit-hr', stateId: 8, changed: true }),
      ]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(4, { status: 'DONE', text: 'Faster setup.' }),
        aSummaryRow(5, { source: 'RULE', status: 'DONE' }),
      ]);
      history.read.mockResolvedValueOnce(
        new Map([[5n, aContext({ listing: null, previous: null, lastListed: null, earlier: [] })]]),
      );
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['PRICE_CHANGED'] });

      const lastChanges = await service.lastChanges({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(history.read).toHaveBeenCalledWith({
        changes: [{ snapshot: aPoll(5, { competitorId: 'orbit-hr', stateId: 8, changed: true }), stateId: 8 }],
      });
      expect(lastChanges).toEqual([
        {
          competitorId: 'acme-crm',
          lastChange: { fetchedAt: '2026-12-01T10:04:00.000Z', summary: 'Faster setup.', summaryStatus: 'DONE', changes: null },
        },
        {
          competitorId: 'orbit-hr',
          lastChange: { fetchedAt: '2026-12-01T10:05:00.000Z', summary: null, summaryStatus: 'DONE', changes: ['PRICE_CHANGED'] },
        },
      ]);
    });

    it.each(['PENDING', 'UNAVAILABLE'] as const)('gives the %s status of a summary that is not done', async (status) => {
      snapshots.find.mockResolvedValueOnce([aPoll(4, { changed: true })]);
      summaries.find.mockResolvedValueOnce([aSummaryRow(4, { status })]);

      const [last] = await service.lastChanges({ competitorIds: ['acme-crm'] });

      expect(last?.lastChange).toMatchObject({ summary: null, summaryStatus: status, changes: null });
    });
  });
});
