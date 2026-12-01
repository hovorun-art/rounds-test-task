import type { Clock } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { Listing } from '@competitor-pulse/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { ListingNormalizer } from '../../domain/listing/listing-normalizer.js';
import type { ListingSource } from '../../domain/listing/listing-source.js';
import type { ListingStateRepository, ListingStateRecord } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { CompetitorPollImpl } from './competitor-poll.impl.js';

const STARTED = new Date('2026-12-01T10:00:00.000Z');
const FINISHED = new Date('2026-12-01T10:00:02.000Z');

const aListing = (title: string): Listing => ({
  title,
  tagline: null,
  description: null,
  price: { text: null, amount: null, currency: null, period: null },
});

const aState = (id: number, title: string): ListingStateRecord => ({
  id,
  competitorId: 'acme-crm',
  hash: `hash-${id}`,
  listing: aListing(title),
});

const aPoll = (overrides: Partial<SnapshotRecord> = {}): SnapshotRecord => ({
  id: 7n,
  competitorId: 'acme-crm',
  status: 'POLLING',
  createdAt: STARTED,
  fetchedAt: null,
  outcome: null,
  failure: null,
  stateId: null,
  changed: null,
  ...overrides,
});

const aFinishedPoll = (overrides: Partial<SnapshotRecord>): SnapshotRecord =>
  aPoll({ id: 6n, status: 'POLLED', fetchedAt: STARTED, ...overrides });

describe('CompetitorPollImpl', () => {
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  const source = mockDeep<ListingSource>();
  const normalizer = mockDeep<ListingNormalizer>();
  const clock = mockDeep<Clock>();
  const logger = mockDeep<Logger>();
  let poll: CompetitorPollImpl;
  const onRateLimited = async () => undefined;

  beforeEach(() => {
    [snapshots, states, source, normalizer, clock, logger].forEach((mock) => mockReset(mock));
    poll = new CompetitorPollImpl(
      { snapshots, states, source, normalizer, clock, logger },
      { requestTimeoutSeconds: 10, deadlineSeconds: 60 },
    );
    snapshots.add.mockResolvedValueOnce(aPoll());
    snapshots.finish.mockResolvedValueOnce(true);
    clock.now.mockReturnValueOnce(FINISHED);
  });

  /** The source answers a listing titled `title`, which the normalizer turns into the state with `hash`. */
  const sourceListsTitle = (title: string, state: ListingStateRecord) => {
    source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title } });
    normalizer.normalize.mockReturnValueOnce({ listing: state.listing, hash: state.hash });
    states.find.mockResolvedValueOnce(state);
  };

  describe('what the last poll was', () => {
    it('does not mark the first poll as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(null);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith({
        id: 7n,
        fetchedAt: FINISHED,
        outcome: 'LISTED',
        failure: null,
        stateId: 1,
        changed: false,
      });
    });

    it('marks a field change as changed', async () => {
      sourceListsTitle('Acme CRM', aState(2, 'Acme CRM'));
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith(expect.objectContaining({ stateId: 2, changed: true }));
    });

    it('does not mark the same listing as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith(expect.objectContaining({ stateId: 1, changed: false }));
    });

    it('adds the state when the listing is new and compares the added one', async () => {
      const added = aState(2, 'Acme CRM');
      source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title: 'Acme CRM' } });
      normalizer.normalize.mockReturnValueOnce({ listing: added.listing, hash: added.hash });
      states.find.mockResolvedValueOnce(null);
      states.add.mockResolvedValueOnce(added);
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.add).toHaveBeenCalledWith({
        competitorId: 'acme-crm',
        hash: 'hash-2',
        listing: added.listing,
        raw: { title: 'Acme CRM' },
      });
      expect(snapshots.finish).toHaveBeenCalledWith(expect.objectContaining({ stateId: 2, changed: true }));
    });

    it('marks a listing that went missing as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith({
        id: 7n,
        fetchedAt: FINISHED,
        outcome: 'NOT_LISTED',
        failure: null,
        stateId: null,
        changed: true,
      });
    });

    it('marks a listing that came back as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'NOT_LISTED' }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'LISTED', changed: true }));
    });

    it('does not mark a second not-listed poll as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'NOT_LISTED' }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'NOT_LISTED', changed: false }));
    });

    it('compares with the last poll that is not failed, before this poll', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.findPrevious).toHaveBeenCalledWith({ competitorId: 'acme-crm', beforeId: 7n });
    });

    it('does not mark a failed poll as changed and keeps its reason', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'FAILED', failure: 'TIMEOUT' });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.finish).toHaveBeenCalledWith({
        id: 7n,
        fetchedAt: FINISHED,
        outcome: 'FAILED',
        failure: 'TIMEOUT',
        stateId: null,
        changed: false,
      });
      expect(snapshots.findPrevious).not.toHaveBeenCalled();
    });
  });

  describe('a 429', () => {
    it('keeps the same poll, reports the wait and asks again', async () => {
      const waits: number[] = [];
      source.fetch.mockResolvedValueOnce({ kind: 'RATE_LIMITED', retryAfterSeconds: 5 });
      clock.now.mockReset();
      clock.now.mockReturnValueOnce(new Date('2026-12-01T10:00:05.000Z')).mockReturnValueOnce(FINISHED);
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(null);

      await poll.poll({
        competitorId: 'acme-crm',
        onRateLimited: async ({ retryAfterSeconds }) => {
          waits.push(retryAfterSeconds);
        },
      });

      expect(waits).toEqual([5]);
      expect(snapshots.add).toHaveBeenCalledTimes(1);
      expect(snapshots.finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'LISTED' }));
    });

    it('finishes as rate limited when no request could end by the deadline', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 });
      clock.now.mockReset();
      // 10:00:55 + the 10 s request timeout is past the 10:01:00 deadline
      clock.now
        .mockReturnValueOnce(new Date('2026-12-01T10:00:55.000Z'))
        .mockReturnValueOnce(new Date('2026-12-01T10:00:55.000Z'));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(source.fetch).toHaveBeenCalledTimes(1);
      expect(snapshots.finish).toHaveBeenCalledWith({
        id: 7n,
        fetchedAt: new Date('2026-12-01T10:00:55.000Z'),
        outcome: 'FAILED',
        failure: 'RATE_LIMITED',
        stateId: null,
        changed: false,
      });
    });
  });

  describe('a late answer', () => {
    it('does not finish a swept poll', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(null);
      snapshots.finish.mockReset();
      snapshots.finish.mockResolvedValueOnce(false);

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.finish).toHaveBeenCalledTimes(1);
    });

    it('leaves the poll for the sweep when saving fails', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.findPrevious.mockResolvedValueOnce(null);
      snapshots.finish.mockReset();
      snapshots.finish.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
