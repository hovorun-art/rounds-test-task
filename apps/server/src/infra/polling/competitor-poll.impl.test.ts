import type { Clock } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { Listing } from '@competitor-pulse/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { DatabaseTransaction } from '../../domain/database/database-transaction.js';
import type { ChangeHistory } from '../../domain/summary/change-history.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';
import type { ListingNormalizer } from '../../domain/listing/listing-normalizer.js';
import type { ListingSource } from '../../domain/listing/listing-source.js';
import type { ListingStateRepository, ListingStateRecord } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotFinish, SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { CompetitorPollImpl } from './competitor-poll.impl.js';

const STARTED = new Date('2026-12-01T10:00:00.000Z');
const FINISHED = new Date('2026-12-01T10:00:02.000Z');
/** The start the stored poll row holds: not the clock's, so a test shows which of the two the code names. */
const POLL_START = new Date('2026-12-01T09:59:59.000Z');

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
  createdAt: POLL_START,
  fetchedAt: null,
  outcome: null,
  failure: null,
  stateId: null,
  changed: null,
  ...overrides,
});

/** The update that finishes the poll 7, named by its id and its start (the day partition it lives in): all of its data. */
const finished = (data: Omit<SnapshotFinish, 'status'>) => ({
  where: { id: 7n, createdAt: POLL_START, status: 'POLLING' },
  data: { status: 'POLLED', ...data },
});

/** The update that finishes the poll 7: only the named data matters. */
const finishedWith = (data: Partial<SnapshotFinish>) => ({
  where: { id: 7n, createdAt: POLL_START, status: 'POLLING' },
  data: expect.objectContaining(data),
});

const aFinishedPoll = (overrides: Partial<SnapshotRecord>): SnapshotRecord =>
  aPoll({ id: 6n, status: 'POLLED', fetchedAt: STARTED, ...overrides });

describe('CompetitorPollImpl', () => {
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  const summaries = mockDeep<ChangeSummaryRepository>();
  const classifier = mockDeep<ChangeClassifier>();
  const history = mockDeep<ChangeHistory>();
  const transaction = mockDeep<DatabaseTransaction>();
  const source = mockDeep<ListingSource>();
  const normalizer = mockDeep<ListingNormalizer>();
  const clock = mockDeep<Clock>();
  const logger = mockDeep<Logger>();
  let poll: CompetitorPollImpl;
  const onRateLimited = async () => undefined;

  beforeEach(() => {
    [snapshots, states, summaries, classifier, history, transaction, source, normalizer, clock, logger].forEach((mock) =>
      mockReset(mock),
    );
    poll = new CompetitorPollImpl(
      {
        snapshots,
        states,
        summaries,
        classifier,
        history,
        transaction,
        source,
        normalizer,
        clock,
        logger,
      },
      { requestTimeoutSeconds: 10, deadlineSeconds: 60, retentionDays: 90 },
    );
    transaction.run.mockImplementationOnce(({ work }) => work());
    snapshots.create.mockResolvedValueOnce(aPoll());
    snapshots.update.mockResolvedValueOnce(1);
    clock.now.mockReturnValueOnce(STARTED).mockReturnValueOnce(FINISHED);
  });

  /** The source answers a listing titled `title`, which the normalizer turns into the state with `hash`. */
  const sourceListsTitle = (title: string, state: ListingStateRecord) => {
    source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title } });
    normalizer.normalize.mockReturnValueOnce({
      listing: state.listing,
      hash: state.hash,
    });
    states.find.mockResolvedValueOnce([state]);
  };

  it('starts the poll at the time of its clock', async () => {
    sourceListsTitle('Acme', aState(1, 'Acme'));
    snapshots.find.mockResolvedValueOnce([]);

    await poll.poll({ competitorId: 'acme-crm', onRateLimited });

    expect(snapshots.create).toHaveBeenCalledWith({
      competitorId: 'acme-crm',
      startedAt: STARTED,
    });
  });

  describe('what the last poll was', () => {
    it('does not mark the first poll as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(
        finished({
          fetchedAt: FINISHED,
          outcome: 'LISTED',
          failure: null,
          stateId: 1,
          changed: false,
        }),
      );
    });

    it('asks the source for the competitor and normalizes what it answered', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(source.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(normalizer.normalize).toHaveBeenCalledWith({
        raw: { title: 'Acme' },
      });
    });

    it('marks a field change as changed', async () => {
      sourceListsTitle('Acme CRM', aState(2, 'Acme CRM'));
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 2, changed: true }));
    });

    it('does not mark the same listing as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.find).toHaveBeenCalledWith({
        where: { competitorId: 'acme-crm', hash: 'hash-1' },
      });
      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 1, changed: false }));
    });

    it('adds the state when the listing is new and compares the added one', async () => {
      const added = aState(2, 'Acme CRM');
      source.fetch.mockResolvedValueOnce({
        kind: 'LISTED',
        raw: { title: 'Acme CRM' },
      });
      normalizer.normalize.mockReturnValueOnce({
        listing: added.listing,
        hash: added.hash,
      });
      states.find.mockResolvedValueOnce([]);
      states.create.mockResolvedValueOnce(added);
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.create).toHaveBeenCalledWith({
        competitorId: 'acme-crm',
        hash: 'hash-2',
        listing: added.listing,
        raw: { title: 'Acme CRM' },
      });
      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 2, changed: true }));
    });

    it('reads the state back when another poll created it first', async () => {
      const existing = aState(2, 'Acme CRM');
      sourceListsTitle('Acme CRM', existing);
      states.find.mockReset();
      states.find.mockResolvedValueOnce([]).mockResolvedValueOnce([existing]);
      states.create.mockResolvedValueOnce(null);
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 2 }));
    });

    it('does not mark a first poll that finds nothing as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(
        finished({
          fetchedAt: FINISHED,
          outcome: 'NOT_LISTED',
          failure: null,
          stateId: null,
          changed: false,
        }),
      );
    });

    it('marks a listing that went missing as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(
        finished({
          fetchedAt: FINISHED,
          outcome: 'NOT_LISTED',
          failure: null,
          stateId: null,
          changed: true,
        }),
      );
    });

    it('marks a listing that came back as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED', changed: true }));
    });

    it('does not mark a second not-listed poll as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'NOT_LISTED', changed: false }));
    });

    it('compares with the last poll that is not failed, before this poll', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.find).toHaveBeenCalledWith({
        where: {
          competitorId: 'acme-crm',
          status: 'POLLED',
          outcome: { not: 'FAILED' },
          id: { lt: 7n },
          createdAt: { gte: new Date('2026-09-02T09:59:59.000Z') },
        },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
    });

    it('does not mark a failed poll as changed and keeps its reason', async () => {
      source.fetch.mockResolvedValueOnce({
        kind: 'FAILED',
        failure: 'TIMEOUT',
      });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(
        finished({
          fetchedAt: FINISHED,
          outcome: 'FAILED',
          failure: 'TIMEOUT',
          stateId: null,
          changed: false,
        }),
      );
      expect(snapshots.find).not.toHaveBeenCalled();
    });
  });

  describe('a 429', () => {
    /** After the start, the clock answers these times to "may I ask again?" and "when did the poll end?". */
    const clockSays = (...times: string[]) => {
      clock.now.mockReset();
      clock.now.mockReturnValueOnce(STARTED);
      times.forEach((time) => clock.now.mockReturnValueOnce(new Date(time)));
    };

    it('keeps the same poll, reports the wait and asks again', async () => {
      const onWait = vi.fn(async () => undefined);
      source.fetch.mockResolvedValueOnce({
        kind: 'RATE_LIMITED',
        retryAfterSeconds: 5,
      });
      clockSays('2026-12-01T10:00:05.000Z', '2026-12-01T10:00:06.000Z');
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited: onWait });

      expect(onWait).toHaveBeenCalledWith({ retryAfterSeconds: 5 });
      expect(source.fetch).toHaveBeenCalledTimes(2);
      expect(source.fetch).toHaveBeenNthCalledWith(2, {
        competitorId: 'acme-crm',
      });
      expect(snapshots.create).toHaveBeenCalledTimes(1);
      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED' }));
    });

    it('waits for each of two 429s and finishes listed when the third answer is a listing', async () => {
      const onWait = vi.fn(async () => undefined);
      source.fetch
        .mockResolvedValueOnce({ kind: 'RATE_LIMITED', retryAfterSeconds: 5 })
        .mockResolvedValueOnce({ kind: 'RATE_LIMITED', retryAfterSeconds: 5 });
      clockSays('2026-12-01T10:00:05.000Z', '2026-12-01T10:00:10.000Z', FINISHED.toISOString());
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited: onWait });

      expect(onWait).toHaveBeenCalledTimes(2);
      expect(source.fetch).toHaveBeenCalledTimes(3);
      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED' }));
    });

    it('asks again when the next request can end exactly at the deadline', async () => {
      source.fetch.mockResolvedValueOnce({
        kind: 'RATE_LIMITED',
        retryAfterSeconds: 5,
      });
      clockSays('2026-12-01T10:00:49.000Z', FINISHED.toISOString());
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(source.fetch).toHaveBeenCalledTimes(2);
    });

    it('finishes as rate limited when the next request could end 1 ms after the deadline', async () => {
      const onWait = vi.fn(async () => undefined);
      source.fetch.mockResolvedValueOnce({
        kind: 'RATE_LIMITED',
        retryAfterSeconds: 30,
      });
      clockSays('2026-12-01T10:00:49.001Z', '2026-12-01T10:00:49.001Z');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited: onWait });

      expect(onWait).toHaveBeenCalledWith({ retryAfterSeconds: 30 });
      expect(source.fetch).toHaveBeenCalledTimes(1);
      expect(snapshots.update).toHaveBeenCalledWith(
        finished({
          fetchedAt: new Date('2026-12-01T10:00:49.001Z'),
          outcome: 'FAILED',
          failure: 'RATE_LIMITED',
          stateId: null,
          changed: false,
        }),
      );
    });
  });

  describe('the summary row of a changed poll', () => {
    /** The history knows the poll 7, whatever its listings. */
    const historyKnowsThePoll = () =>
      history.read.mockResolvedValueOnce(
        new Map([[7n, { listing: null, before: null, classify: { listing: null, previous: null, lastListed: null, earlier: [] } }]]),
      );

    /** The poll 7 lists "Acme CRM" (the state 2, new) after a listed poll with the state 1. */
    const pollChangesFromState1 = () => {
      const [before, after] = [aState(1, 'Acme'), aState(2, 'Acme CRM')];
      source.fetch.mockResolvedValueOnce({
        kind: 'LISTED',
        raw: { title: 'Acme CRM' },
      });
      normalizer.normalize.mockReturnValueOnce({
        listing: after.listing,
        hash: after.hash,
      });
      states.find.mockResolvedValueOnce([]);
      states.create.mockResolvedValueOnce(after);
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);
      return { before, after };
    };

    it('is done by code when the classifier says code writes it', async () => {
      pollChangesFromState1();
      historyKnowsThePoll();
      classifier.classify.mockReturnValueOnce({
        source: 'RULE',
        kinds: ['PRICE_CHANGED'],
      });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).toHaveBeenCalledWith({
        snapshotId: 7n,
        snapshotCreatedAt: POLL_START,
        source: 'RULE',
        status: 'DONE',
      });
    });

    it('is pending for the LLM when the classifier says the LLM writes it', async () => {
      pollChangesFromState1();
      historyKnowsThePoll();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).toHaveBeenCalledWith({
        snapshotId: 7n,
        snapshotCreatedAt: POLL_START,
        source: 'LLM',
        status: 'PENDING',
      });
    });

    it('is written inside the transaction of the finish', async () => {
      pollChangesFromState1();
      historyKnowsThePoll();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      const order: string[] = [];
      transaction.run.mockReset();
      transaction.run.mockImplementationOnce(async ({ work }) => {
        order.push('transaction starts');
        const result = await work();
        order.push('transaction ends');
        return result;
      });
      summaries.create.mockImplementationOnce(async () => {
        order.push('row is created');
        return null;
      });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(order).toEqual(['transaction starts', 'row is created', 'transaction ends']);
    });

    it('is classified from the context the history gives for the poll and the state it found', async () => {
      const { before, after } = pollChangesFromState1();
      const classify = { listing: after.listing, previous: null, lastListed: null, earlier: [before.listing] };
      history.read.mockResolvedValueOnce(new Map([[7n, { listing: after.listing, before: before.listing, classify }]]));
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(history.read).toHaveBeenCalledWith({ changes: [{ snapshot: aPoll(), stateId: 2 }] });
      expect(classifier.classify).toHaveBeenCalledWith(classify);
    });

    it('reads a delisting with no state', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);
      history.read.mockResolvedValueOnce(
        new Map([[7n, { listing: null, before: null, classify: { listing: null, previous: null, lastListed: null, earlier: [] } }]]),
      );
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['DELISTED'] });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(history.read).toHaveBeenCalledWith({ changes: [{ snapshot: aPoll(), stateId: null }] });
      expect(summaries.create).toHaveBeenCalledWith({
        snapshotId: 7n,
        snapshotCreatedAt: POLL_START,
        source: 'RULE',
        status: 'DONE',
      });
    });

    it('Classification fails in the poll', async () => {
      pollChangesFromState1();
      historyKnowsThePoll();
      classifier.classify.mockImplementationOnce(() => {
        throw new Error('bad listing');
      });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED', changed: true }));
      expect(summaries.create).toHaveBeenCalledWith({
        snapshotId: 7n,
        snapshotCreatedAt: POLL_START,
        source: 'LLM',
        status: 'PENDING',
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('is not written for a failed poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'FAILED', failure: 'TIMEOUT' });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('is not written for a second not-listed poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('is not written for a poll that did not change', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'LISTED', stateId: 1 })]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('is not written for a late answer of a poll that was already swept', async () => {
      pollChangesFromState1();
      historyKnowsThePoll();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      snapshots.update.mockReset();
      snapshots.update.mockResolvedValueOnce(0);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('leaves the poll for the sweep when the row cannot be written', async () => {
      pollChangesFromState1();
      historyKnowsThePoll();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      summaries.create.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('a late answer', () => {
    it('does not finish a swept poll', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.update.mockReset();
      snapshots.update.mockResolvedValueOnce(0);

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.update).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith({
        message: 'Poll was already finished',
        details: { competitorId: 'acme-crm' },
      });
    });

    it('leaves the poll for the sweep when saving fails', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.update.mockReset();
      snapshots.update.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('Removed while due: stores nothing and asks the source nothing when the competitor is no longer tracked', async () => {
      snapshots.create.mockReset();
      snapshots.create.mockResolvedValueOnce(null);

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(source.fetch).not.toHaveBeenCalled();
      expect(snapshots.update).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('A used listing state is kept: finds or creates the state again when it was deleted under the poll', async () => {
      const gone = aState(1, 'Acme');
      const renewed = aState(2, 'Acme');
      sourceListsTitle('Acme', gone);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.update.mockReset();
      snapshots.update.mockRejectedValueOnce(new Error('foreign key')).mockResolvedValueOnce(1);
      transaction.run.mockImplementationOnce(({ work }) => work());
      states.find.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      states.create.mockResolvedValueOnce(renewed);
      normalizer.normalize.mockReturnValueOnce({ listing: renewed.listing, hash: renewed.hash });
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenLastCalledWith(finishedWith({ outcome: 'LISTED', stateId: 2 }));
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('leaves the poll for the sweep when the save on the renewed state fails too', async () => {
      const gone = aState(1, 'Acme');
      const renewed = aState(2, 'Acme');
      sourceListsTitle('Acme', gone);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.update.mockReset();
      snapshots.update.mockRejectedValueOnce(new Error('foreign key')).mockRejectedValueOnce(new Error('database down'));
      transaction.run.mockImplementationOnce(({ work }) => work());
      states.find.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      states.create.mockResolvedValueOnce(renewed);
      normalizer.normalize.mockReturnValueOnce({ listing: renewed.listing, hash: renewed.hash });
      snapshots.find.mockResolvedValueOnce([]);

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.update).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('does not retry a failed save when its state is still there', async () => {
      const state = aState(1, 'Acme');
      sourceListsTitle('Acme', state);
      snapshots.find.mockResolvedValueOnce([]);
      snapshots.update.mockReset();
      snapshots.update.mockRejectedValueOnce(new Error('database down'));
      states.find.mockResolvedValueOnce([state]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('fetches nothing when the poll cannot be started', async () => {
      snapshots.create.mockReset();
      snapshots.create.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(source.fetch).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('leaves the poll for the sweep when the listing cannot be normalized', async () => {
      source.fetch.mockResolvedValueOnce({
        kind: 'LISTED',
        raw: { title: 'Acme' },
      });
      normalizer.normalize.mockImplementationOnce(() => {
        throw new Error('bad listing');
      });

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(snapshots.update).not.toHaveBeenCalled();
    });

    it('leaves the poll for the sweep when the state cannot be stored', async () => {
      const state = aState(1, 'Acme');
      source.fetch.mockResolvedValueOnce({
        kind: 'LISTED',
        raw: { title: 'Acme' },
      });
      normalizer.normalize.mockReturnValueOnce({
        listing: state.listing,
        hash: state.hash,
      });
      states.find.mockResolvedValueOnce([]);
      states.create.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(snapshots.update).not.toHaveBeenCalled();
    });
  });
});
