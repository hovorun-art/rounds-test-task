import type { Listing } from '@competitor-pulse/contracts';
import type { Clock } from '@competitor-pulse/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { TrackedCompetitor } from '../../domain/competitor/tracked-competitor.js';
import type { ListingStateRecord, ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { ChangeSummaryRecord, ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';
import type { SummaryText } from '../../domain/summary/summary-text.js';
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
  missing: [],
  ...overrides,
});

const aSummaryRow = (snapshotId: number, overrides: Partial<ChangeSummaryRecord> = {}): ChangeSummaryRecord => ({
  id: snapshotId,
  snapshotId: BigInt(snapshotId),
  snapshotCreatedAt: new Date('2026-12-01T10:00:00.000Z'),
  beforeStateId: null,
  afterStateId: null,
  kinds: [],
  source: 'LLM',
  status: 'PENDING',
  text: null,
  attempts: 0,
  nextAttemptAt: new Date('2026-12-01T10:00:00.000Z'),
  ...overrides,
});

describe('SnapshotServiceImpl', () => {
  const tracked = mockDeep<TrackedCompetitor>();
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  const summaries = mockDeep<ChangeSummaryRepository>();
  const summaryText = mockDeep<SummaryText>();
  const clock = mockDeep<Clock>();
  let service: SnapshotServiceImpl;

  beforeEach(() => {
    [tracked, snapshots, states, summaries, summaryText, clock].forEach((mock) => mockReset(mock));
    // Every read bounds its polls by the retention, counted back from now once.
    clock.now.mockReturnValueOnce(NOW);
    service = new SnapshotServiceImpl(
      { tracked, snapshots, states, summaries, summaryText, clock },
      { retentionDays: RETENTION_DAYS },
    );
  });

  function competitorIsTracked() {
    tracked.require.mockResolvedValueOnce();
  }

  describe('list', () => {
    it('refuses an id not tracked', async () => {
      tracked.require.mockRejectedValueOnce(new CompetitorNotTrackedError({ id: 'acme-crm' }));

      await expect(service.list({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('asks for a page of 100 and carries the listing of a listed poll', async () => {
      competitorIsTracked();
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
          title: 'Acme CRM',
          tagline: null,
          price: '$49/mo',
          description: null,
          listing: aListing('$49/mo', 49),
          missing: [],
          failure: null,
          previous: null,
          summary: null,
          summarySource: null,
          summaryStatus: null,
          changes: null,
        },
      ]);
    });

    it('Flat listing fields', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([
        aState(5, { ...aListing('$29/mo', 29), tagline: 'Simple CRM', description: 'Track leads.' }),
      ]);

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({ title: 'Acme CRM', tagline: 'Simple CRM', price: '$29/mo', description: 'Track leads.' });
    });

    it('Flat fields without a listing', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([
        aPoll(3, { outcome: 'NOT_LISTED' }),
        aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' }),
      ]);

      const page = await service.list({ competitorId: 'acme-crm' });

      const noFields = { title: null, tagline: null, price: null, description: null };
      expect(page[0]).toMatchObject(noFields);
      expect(page[1]).toMatchObject(noFields);
    });

    it('gives a null flat price for a listing whose price has no text', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([aState(5, { ...aListing('', 0), price: { text: null, amount: null, currency: null, period: null } })]);

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({ title: 'Acme CRM', price: null });
    });

    it('A failed poll carries its reason', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(2, { outcome: 'FAILED', failure: 'TIMEOUT' })]);

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({ outcome: 'FAILED', failure: 'TIMEOUT', listing: null });
    });

    it('A not-listed poll', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(3, { outcome: 'NOT_LISTED' })]);

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({ outcome: 'NOT_LISTED', failure: null, listing: null });
    });

    it('carries what was before a changed poll when it was not listed', async () => {
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      expect(poll).toMatchObject({ summary: null, summarySource: null, summaryStatus: 'PENDING', changes: null });
    });

    it('An LLM summary', async () => {
      aChangedPage(aSummaryRow(2, { status: 'DONE', text: 'The tagline now promises faster setup.' }));

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({
        summary: 'The tagline now promises faster setup.',
        summarySource: 'LLM',
        summaryStatus: 'DONE',
        changes: null,
      });
    });

    it('A code summary', async () => {
      aChangedPage(
        aSummaryRow(2, {
          source: 'RULE',
          status: 'DONE',
          kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
          beforeStateId: 5,
          afterStateId: 6,
        }),
      );
      summaryText.write.mockReturnValueOnce({ text: 'Price changed from $49/mo to $59/mo. Tagline removed.' });

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(summaryText.write).toHaveBeenCalledWith({
        kinds: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
        before: aListing('$49/mo', 49),
        after: aListing('$59/mo', 59),
      });
      expect(poll).toMatchObject({
        summary: 'Price changed from $49/mo to $59/mo. Tagline removed.',
        summarySource: 'CODE',
        summaryStatus: 'DONE',
        changes: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
      });
    });

    it('A reused summary', async () => {
      aChangedPage(aSummaryRow(2, { status: 'DONE', text: 'Cheaper.', beforeStateId: 5, afterStateId: 6 }));

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(summaryText.write).not.toHaveBeenCalled();
      expect(poll).toMatchObject({ summary: 'Cheaper.', summarySource: 'LLM', summaryStatus: 'DONE', changes: null });
    });

    it('reads the listing a code summary compares with in the one listing read, though no poll on the page has it', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(3, { stateId: 6, changed: true })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { outcome: 'NOT_LISTED', changed: true })]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(3, { source: 'RULE', status: 'DONE', kinds: ['BACK', 'PRICE_CHANGED'], beforeStateId: 5, afterStateId: 6 }),
      ]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);
      summaryText.write.mockReturnValueOnce({ text: 'Listed again. Price changed from $49/mo to $59/mo.' });

      await service.list({ competitorId: 'acme-crm' });

      expect(states.find).toHaveBeenCalledTimes(1);
      expect(states.find).toHaveBeenCalledWith({ where: { id: { in: [6, 5] } } });
      expect(summaryText.write).toHaveBeenCalledWith({
        kinds: ['BACK', 'PRICE_CHANGED'],
        before: aListing('$49/mo', 49),
        after: aListing('$59/mo', 59),
      });
    });

    it('writes a first listing with no listing before it', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 6, changed: true })]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(1, { source: 'RULE', status: 'DONE', kinds: ['NOW_LISTED'], beforeStateId: null, afterStateId: 6 }),
      ]);
      states.find.mockResolvedValueOnce([aState(6, aListing('$59/mo', 59))]);
      summaryText.write.mockReturnValueOnce({ text: 'Now listed.' });

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(states.find).toHaveBeenCalledWith({ where: { id: { in: [6] } } });
      expect(summaryText.write).toHaveBeenCalledWith({ kinds: ['NOW_LISTED'], before: null, after: aListing('$59/mo', 59) });
      expect(poll?.summary).toBe('Now listed.');
    });

    it('Listed again with a new price', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([
        aPoll(3, { stateId: 6, changed: true }),
        aPoll(2, { outcome: 'NOT_LISTED', changed: true }),
      ]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(3, { source: 'RULE', status: 'DONE', kinds: ['BACK', 'PRICE_CHANGED'], beforeStateId: 5, afterStateId: 6 }),
        aSummaryRow(2, { source: 'RULE', status: 'DONE', kinds: ['DELISTED'], beforeStateId: 5 }),
      ]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);
      summaryText.write.mockReturnValueOnce({ text: 'Listed again. Price changed from $49/mo to $59/mo.' });
      summaryText.write.mockReturnValueOnce({ text: 'No longer listed (404).' });

      const [listedAgain, delisted] = await service.list({ competitorId: 'acme-crm' });

      expect(summaryText.write).toHaveBeenCalledWith({
        kinds: ['BACK', 'PRICE_CHANGED'],
        before: aListing('$49/mo', 49),
        after: aListing('$59/mo', 59),
      });
      expect(summaryText.write).toHaveBeenNthCalledWith(2, { kinds: ['DELISTED'], before: aListing('$49/mo', 49), after: null });
      expect(listedAgain?.summary).toBe('Listed again. Price changed from $49/mo to $59/mo.');
      expect(delisted?.summary).toBe('No longer listed (404).');
    });

    it('gives each change of a page the summary stored with it', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { stateId: 6, changed: true }),
        aPoll(3, { stateId: 5, changed: true }),
        aPoll(2, { stateId: 5, changed: true }),
      ]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(4, { source: 'RULE', status: 'DONE', kinds: ['PRICE_CHANGED'], beforeStateId: 5, afterStateId: 6 }),
        aSummaryRow(3, { source: 'LLM', status: 'DONE', text: 'Cheaper.' }),
        aSummaryRow(2, { source: 'RULE', status: 'DONE', kinds: ['TAGLINE_REMOVED'], beforeStateId: 5, afterStateId: 5 }),
      ]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);
      summaryText.write.mockReturnValueOnce({ text: 'Price changed from $49/mo to $59/mo.' });
      summaryText.write.mockReturnValueOnce({ text: 'Tagline removed.' });

      const page = await service.list({ competitorId: 'acme-crm' });

      expect(states.find).toHaveBeenCalledTimes(1);
      expect(page.map((poll) => [poll.summary, poll.summarySource, poll.changes])).toEqual([
        ['Price changed from $49/mo to $59/mo.', 'CODE', ['PRICE_CHANGED']],
        ['Cheaper.', 'LLM', null],
        ['Tagline removed.', 'CODE', ['TAGLINE_REMOVED']],
      ]);
    });

    it.each(['UNUSABLE', 'UNAVAILABLE', 'CAP_REACHED'] as const)('No summary and why: %s', async (status) => {
      aChangedPage(aSummaryRow(2, { status }));

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(poll).toMatchObject({ summary: null, summarySource: null, summaryStatus: status, changes: null });
    });

    it('An unchanged poll has no summary state', async () => {
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5 })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49))]);

      const [poll] = await service.list({ competitorId: 'acme-crm' });

      expect(summaries.find).not.toHaveBeenCalled();
      expect(poll).toMatchObject({ summary: null, summarySource: null, summaryStatus: null, changes: null });
    });
  });

  describe('prices', () => {
    it('refuses an id not tracked', async () => {
      tracked.require.mockRejectedValueOnce(new CompetitorNotTrackedError({ id: 'acme-crm' }));

      await expect(service.prices({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('holds a point at the first poll and at each change of the price or of being listed', async () => {
      competitorIsTracked();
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
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(1, { stateId: 5 })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 6, changed: true })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39)), aState(6, aListing('$39.00/mo', 39))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => [point.fetchedAt, point.price?.text])).toEqual([
        ['2026-12-01T10:01:00.000Z', '$39/mo'],
      ]);
    });

    it('holds a point when the period changes at the same amount', async () => {
      competitorIsTracked();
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
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([aPoll(1, { outcome: 'NOT_LISTED' })]);
      snapshots.find.mockResolvedValueOnce([aPoll(2, { stateId: 5, changed: true })]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$39/mo', 39))]);

      const points = await service.prices({ competitorId: 'acme-crm' });

      expect(points.map((point) => point.price?.text ?? null)).toEqual([null, '$39/mo']);
    });

    it('compares an unreadable price as text', async () => {
      competitorIsTracked();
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
      competitorIsTracked();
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
      tracked.require.mockRejectedValueOnce(new CompetitorNotTrackedError({ id: 'acme-crm' }));

      await expect(service.current({ competitorId: 'acme-crm' })).rejects.toThrow(
        new CompetitorNotTrackedError({ id: 'acme-crm' }),
      );
    });

    it('gives each field the time of the poll that gave it its value', async () => {
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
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
      competitorIsTracked();
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      states.find.mockResolvedValueOnce([]);

      const current = await service.current({ competitorId: 'acme-crm' });

      expect(current).toEqual({ ...nothing, lastPoll: null, notListed: null });
    });

    it('has no listing when every poll failed', async () => {
      competitorIsTracked();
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

    it('Since starts at the oldest kept poll', async () => {
      competitorIsTracked();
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

    it('Previous across a long gap', async () => {
      competitorIsTracked();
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

    it('gives nothing when no competitor has a changed poll, without reading summaries or listings', async () => {
      snapshots.find.mockResolvedValueOnce([]);

      const lastChanges = await service.lastChanges({ competitorIds: ['acme-crm'] });

      expect(lastChanges).toEqual([]);
      expect(summaries.find).not.toHaveBeenCalled();
      expect(states.find).not.toHaveBeenCalled();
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
            summarySource: 'LLM',
            summaryStatus: 'DONE',
            changes: null,
          },
        },
      ]);
    });

    it('A code change in the list', async () => {
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(4, { source: 'RULE', status: 'DONE', kinds: ['PRICE_CHANGED'], beforeStateId: 5, afterStateId: 6 }),
      ]);
      states.find.mockResolvedValueOnce([aState(5, aListing('$49/mo', 49)), aState(6, aListing('$59/mo', 59))]);
      summaryText.write.mockReturnValueOnce({ text: 'Price changed from $49/mo to $59/mo.' });

      const [last] = await service.lastChanges({ competitorIds: ['acme-crm'] });

      expect(snapshots.find).toHaveBeenCalledTimes(1);
      expect(states.find).toHaveBeenCalledWith({ where: { id: { in: [5, 6] } } });
      expect(summaryText.write).toHaveBeenCalledWith({
        kinds: ['PRICE_CHANGED'],
        before: aListing('$49/mo', 49),
        after: aListing('$59/mo', 59),
      });
      expect(last?.lastChange).toMatchObject({
        summary: 'Price changed from $49/mo to $59/mo.',
        summarySource: 'CODE',
        summaryStatus: 'DONE',
        changes: ['PRICE_CHANGED'],
      });
    });

    it('reads no listing when no last change was written by code', async () => {
      snapshots.find.mockResolvedValueOnce([aPoll(4, { stateId: 6, changed: true })]);
      summaries.find.mockResolvedValueOnce([aSummaryRow(4, { status: 'DONE', text: 'Faster setup.', beforeStateId: 5, afterStateId: 6 })]);

      await service.lastChanges({ competitorIds: ['acme-crm'] });

      expect(states.find).not.toHaveBeenCalled();
    });

    it('gives each competitor the summary of its own last change', async () => {
      snapshots.find.mockResolvedValueOnce([
        aPoll(4, { changed: true }),
        aPoll(5, { competitorId: 'orbit-hr', stateId: 8, changed: true }),
      ]);
      summaries.find.mockResolvedValueOnce([
        aSummaryRow(4, { status: 'DONE', text: 'Faster setup.' }),
        aSummaryRow(5, { source: 'RULE', status: 'DONE', kinds: ['PRICE_CHANGED'], beforeStateId: 7, afterStateId: 8 }),
      ]);
      states.find.mockResolvedValueOnce([aState(7, aListing('$49/mo', 49)), aState(8, aListing('$59/mo', 59))]);
      summaryText.write.mockReturnValueOnce({ text: 'Price changed from $49/mo to $59/mo.' });

      const lastChanges = await service.lastChanges({ competitorIds: ['acme-crm', 'orbit-hr'] });

      expect(lastChanges).toEqual([
        {
          competitorId: 'acme-crm',
          lastChange: {
            fetchedAt: '2026-12-01T10:04:00.000Z',
            summary: 'Faster setup.',
            summarySource: 'LLM',
            summaryStatus: 'DONE',
            changes: null,
          },
        },
        {
          competitorId: 'orbit-hr',
          lastChange: {
            fetchedAt: '2026-12-01T10:05:00.000Z',
            summary: 'Price changed from $49/mo to $59/mo.',
            summarySource: 'CODE',
            summaryStatus: 'DONE',
            changes: ['PRICE_CHANGED'],
          },
        },
      ]);
    });

    it.each(['PENDING', 'UNAVAILABLE'] as const)('gives the %s status of a summary that is not done', async (status) => {
      snapshots.find.mockResolvedValueOnce([aPoll(4, { changed: true })]);
      summaries.find.mockResolvedValueOnce([aSummaryRow(4, { status })]);

      const [last] = await service.lastChanges({ competitorIds: ['acme-crm'] });

      expect(last?.lastChange).toMatchObject({ summary: null, summarySource: null, summaryStatus: status, changes: null });
    });
  });
});
