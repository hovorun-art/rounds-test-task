import type { Clock } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { ChangeKind, Listing } from '@competitor-pulse/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { BannerService } from '../../domain/banner/banner-service.js';
import type { DatabaseTransaction } from '../../domain/database/database-transaction.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeSummaryRecord, ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';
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
  missing: [],
  ...overrides,
});

/** The update that finishes the poll 7, named by its id and its start (the day partition it lives in): all of its data. */
const finished = (data: Omit<SnapshotFinish, 'status' | 'missing'>) => ({
  where: { id: 7n, createdAt: POLL_START, status: 'POLLING' },
  data: { status: 'POLLED', missing: [], ...data },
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
  const transaction = mockDeep<DatabaseTransaction>();
  const source = mockDeep<ListingSource>();
  const normalizer = mockDeep<ListingNormalizer>();
  const clock = mockDeep<Clock>();
  const logger = mockDeep<Logger>();
  const banners = mockDeep<BannerService>();
  let poll: CompetitorPollImpl;
  const onRateLimited = async () => undefined;

  beforeEach(() => {
    [snapshots, states, summaries, classifier, transaction, source, normalizer, clock, logger, banners].forEach((mock) =>
      mockReset(mock),
    );
    poll = new CompetitorPollImpl(
      {
        snapshots,
        states,
        summaries,
        classifier,
        transaction,
        source,
        normalizer,
        clock,
        logger,
        banners,
      },
      { requestTimeoutSeconds: 10, deadlineSeconds: 60, retentionDays: 90, removalPolls: 2 },
    );
    transaction.run.mockImplementationOnce(({ work }) => work());
    snapshots.create.mockResolvedValueOnce(aPoll());
    snapshots.update.mockResolvedValueOnce(1);
    clock.now.mockReturnValueOnce(STARTED).mockReturnValueOnce(FINISHED);
  });

  /** The source answers a listing titled `title`, which the normalizer turns into `state`, found and marked by its hash. */
  const sourceListsTitle = (title: string, state: ListingStateRecord) => {
    source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title } });
    normalizer.normalize.mockReturnValueOnce({
      listing: state.listing,
      hash: state.hash,
      missing: [],
      banner: null,
    });
    states.update.mockResolvedValueOnce(state);
  };

  /** The stuck-poll sweep finished the poll first, so finishing it changes no row. */
  const finishFindsThePollSwept = () => {
    snapshots.update.mockReset();
    snapshots.update.mockResolvedValueOnce(0);
  };

  /** No listed poll came before this one: none at all, or only the given poll (not listed). */
  const noListedPollBefore = (...previous: SnapshotRecord[]) => {
    snapshots.find.mockResolvedValueOnce(previous).mockResolvedValueOnce([]);
  };

  /** The poll before this one is listed, so it is also the last listed poll a listed answer is filled from. */
  const listedPollBefore = (previous: SnapshotRecord) => {
    snapshots.find.mockResolvedValueOnce([previous]).mockResolvedValueOnce([previous]);
    states.find.mockResolvedValueOnce([aState(previous.stateId!, 'Before')]);
  };

  /** The listing before the change is marked used and answered. */
  const beforeIsMarked = (state: ListingStateRecord) => states.update.mockResolvedValueOnce(state);

  /** Code writes the summary of the change. */
  const codeWrites = (...kinds: ChangeKind[]) => classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds });

  it('starts the poll at the time of its clock', async () => {
    sourceListsTitle('Acme', aState(1, 'Acme'));
    noListedPollBefore();

    await poll.poll({ competitorId: 'acme-crm', onRateLimited });

    expect(snapshots.create).toHaveBeenCalledWith({
      competitorId: 'acme-crm',
      startedAt: STARTED,
    });
  });

  describe('what the last poll was', () => {
    it('does not mark the first poll as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      noListedPollBefore();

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
      noListedPollBefore();

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(source.fetch).toHaveBeenCalledWith({ competitorId: 'acme-crm' });
      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ raw: { title: 'Acme' } }));
    });

    it('marks a field change as changed', async () => {
      sourceListsTitle('Acme CRM', aState(2, 'Acme CRM'));
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      beforeIsMarked(aState(1, 'Acme'));
      codeWrites('PRICE_CHANGED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 2, changed: true }));
    });

    it('does not mark the same listing as changed', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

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
        missing: [],
        banner: null,
      });
      states.update.mockResolvedValueOnce(null);
      states.create.mockResolvedValueOnce(added);
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      beforeIsMarked(aState(1, 'Acme'));
      codeWrites('PRICE_CHANGED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.create).toHaveBeenCalledWith({
        competitorId: 'acme-crm',
        hash: 'hash-2',
        listing: added.listing,
        raw: { title: 'Acme CRM' },
      });
      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 2, changed: true }));
    });

    it('marks the state when another poll created it first', async () => {
      const existing = aState(2, 'Acme CRM');
      sourceListsTitle('Acme CRM', existing);
      states.update.mockReset();
      states.update.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
      states.create.mockResolvedValueOnce(null);
      noListedPollBefore();

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.update).toHaveBeenLastCalledWith({
        where: { competitorId: 'acme-crm', hash: 'hash-2' },
        data: { usedAt: POLL_START },
      });
      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ stateId: 2 }));
    });

    it('does not mark a first poll that finds nothing as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      noListedPollBefore();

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
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      beforeIsMarked(aState(1, 'Acme'));
      codeWrites('DELISTED');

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
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })]).mockResolvedValueOnce([]);
      codeWrites('NOW_LISTED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED', changed: true }));
    });

    it('does not mark a second not-listed poll as changed', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      noListedPollBefore(aFinishedPoll({ outcome: 'NOT_LISTED' }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'NOT_LISTED', changed: false }));
    });

    it('compares with the last poll that is not failed, before this poll', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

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
      source.fetch.mockResolvedValueOnce({ kind: 'FAILED', failure: 'TIMEOUT' });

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
      noListedPollBefore();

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
      noListedPollBefore();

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
      noListedPollBefore();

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
    const [ACME, ACME_CRM] = [aState(1, 'Acme'), aState(2, 'Acme CRM')];

    /** The poll 7 lists "Acme CRM" (the state 2) after a listed poll with the state 1, which is marked used. */
    const pollChangesFromState1 = () => {
      sourceListsTitle('Acme CRM', ACME_CRM);
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      beforeIsMarked(ACME);
    };

    /** The row the poll 7 gets for the pair (1, 2): only the named fields differ. */
    const aPairRow = (fields: object) => ({
      snapshotId: 7n,
      snapshotCreatedAt: POLL_START,
      beforeStateId: 1,
      afterStateId: 2,
      ...fields,
    });

    /** A done LLM summary of the same pair, written for an earlier poll. */
    const aDoneLlmRow = (text: string): ChangeSummaryRecord => ({
      ...aPairRow({}),
      id: 3,
      snapshotId: 5n,
      kinds: [],
      source: 'LLM',
      status: 'DONE',
      text,
      attempts: 1,
      nextAttemptAt: STARTED,
    });

    it('Code-covered change is not given up: done by code with the pair and the kinds when the poll is stored', async () => {
      pollChangesFromState1();
      codeWrites('PRICE_CHANGED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).toHaveBeenCalledWith(aPairRow({ kinds: ['PRICE_CHANGED'], source: 'RULE', status: 'DONE' }));
      expect(summaries.find).not.toHaveBeenCalled();
    });

    it('is classified from the listing and the listing before', async () => {
      pollChangesFromState1();
      codeWrites('PRICE_CHANGED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(classifier.classify).toHaveBeenCalledWith({ listing: ACME_CRM.listing, before: ACME.listing, returned: false });
    });

    it('marks its listing and its listing before used at the start of the poll', async () => {
      pollChangesFromState1();
      codeWrites('PRICE_CHANGED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.update).toHaveBeenCalledWith({
        where: { competitorId: 'acme-crm', hash: 'hash-2' },
        data: { usedAt: POLL_START },
      });
      expect(states.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { usedAt: POLL_START } });
    });

    it('A/B flip goes to the LLM once per pair: the flip back is a pair of its own', async () => {
      sourceListsTitle('Acme', ACME);
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 2 }));
      beforeIsMarked(ACME_CRM);
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      summaries.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.find).toHaveBeenCalledWith({
        where: { beforeStateId: 2, afterStateId: 1, status: 'DONE', source: 'LLM' },
        limit: 1,
      });
      expect(summaries.create).toHaveBeenCalledWith(
        aPairRow({ beforeStateId: 2, afterStateId: 1, source: 'LLM', status: 'PENDING' }),
      );
    });

    it('is pending when the pair has no done LLM summary', async () => {
      pollChangesFromState1();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      summaries.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.find).toHaveBeenCalledWith({
        where: { beforeStateId: 1, afterStateId: 2, status: 'DONE', source: 'LLM' },
        limit: 1,
      });
      expect(summaries.create).toHaveBeenCalledWith(aPairRow({ source: 'LLM', status: 'PENDING' }));
    });

    it('reuses the text of a done LLM summary of the same pair', async () => {
      pollChangesFromState1();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      summaries.find.mockResolvedValueOnce([aDoneLlmRow('Renamed to Acme CRM.')]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).toHaveBeenCalledWith(aPairRow({ source: 'LLM', status: 'DONE', text: 'Renamed to Acme CRM.' }));
    });

    it('Reuse lookup fails in the poll', async () => {
      pollChangesFromState1();
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      summaries.find.mockRejectedValueOnce(new Error('database down'));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED', changed: true }));
      expect(summaries.create).toHaveBeenCalledWith(aPairRow({ source: 'LLM', status: 'PENDING' }));
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('Return with a new tagline: compares with the last listed poll before the delisting', async () => {
      sourceListsTitle('Acme CRM', ACME_CRM);
      snapshots.find
        .mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })])
        .mockResolvedValueOnce([aFinishedPoll({ id: 5n, outcome: 'LISTED', stateId: 1 })]);
      states.find.mockResolvedValueOnce([ACME]);
      beforeIsMarked(ACME);
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      summaries.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.find).toHaveBeenLastCalledWith({
        where: {
          competitorId: 'acme-crm',
          status: 'POLLED',
          outcome: 'LISTED',
          id: { lt: 7n },
          createdAt: { gte: new Date('2026-09-02T09:59:59.000Z') },
        },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      });
      expect(classifier.classify).toHaveBeenCalledWith({ listing: ACME_CRM.listing, before: ACME.listing, returned: true });
      expect(summaries.create).toHaveBeenCalledWith(aPairRow({ source: 'LLM', status: 'PENDING' }));
    });

    it('writes a first listing with no listing before and marks none', async () => {
      sourceListsTitle('Acme CRM', ACME_CRM);
      snapshots.find.mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })]).mockResolvedValueOnce([]);
      codeWrites('NOW_LISTED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(classifier.classify).toHaveBeenCalledWith({ listing: ACME_CRM.listing, before: null, returned: true });
      expect(states.update).toHaveBeenCalledTimes(1);
      expect(summaries.create).toHaveBeenCalledWith(
        aPairRow({ beforeStateId: null, kinds: ['NOW_LISTED'], source: 'RULE', status: 'DONE' }),
      );
    });

    it('writes a delisting against the listing of the poll before', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      beforeIsMarked(ACME);
      codeWrites('DELISTED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(classifier.classify).toHaveBeenCalledWith({ listing: null, before: ACME.listing, returned: false });
      expect(summaries.create).toHaveBeenCalledWith(
        aPairRow({ afterStateId: null, kinds: ['DELISTED'], source: 'RULE', status: 'DONE' }),
      );
    });

    it('stores nothing when the listing before was deleted before it could be marked', async () => {
      sourceListsTitle('Acme CRM', ACME_CRM);
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      states.update.mockResolvedValueOnce(null);

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.update).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('stores nothing when the last listing before a delisting was deleted before it could be marked', async () => {
      sourceListsTitle('Acme CRM', ACME_CRM);
      snapshots.find
        .mockResolvedValueOnce([aFinishedPoll({ outcome: 'NOT_LISTED' })])
        .mockResolvedValueOnce([aFinishedPoll({ id: 5n, outcome: 'LISTED', stateId: 1 })]);
      states.update.mockResolvedValueOnce(null);

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.update).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('is written inside the transaction of the finish', async () => {
      pollChangesFromState1();
      codeWrites('PRICE_CHANGED');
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

    it('is not written for a failed poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'FAILED', failure: 'TIMEOUT' });

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('is not written for a second not-listed poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      noListedPollBefore(aFinishedPoll({ outcome: 'NOT_LISTED' }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('is not written for a poll that did not change, and marks only its listing', async () => {
      sourceListsTitle('Acme', ACME);
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
      expect(states.update).toHaveBeenCalledTimes(1);
    });

    it('is not written for a late answer of a poll that was already swept', async () => {
      pollChangesFromState1();
      codeWrites('PRICE_CHANGED');
      finishFindsThePollSwept();

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(summaries.create).not.toHaveBeenCalled();
    });

    it('leaves the poll for the sweep when the row cannot be written', async () => {
      pollChangesFromState1();
      codeWrites('PRICE_CHANGED');
      summaries.create.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('a field the answer lacks', () => {
    const ALL_FIELDS = ['TITLE', 'TAGLINE', 'DESCRIPTION', 'PRICE'];

    /** A listed poll 6 with the state 1, whose answer lacked `missing`. */
    const aListedPoll = (missing: SnapshotRecord['missing'] = [], id = 6n) =>
      aFinishedPoll({ id, outcome: 'LISTED', stateId: 1, changed: false, missing });

    /** The source lists "Acme" with the state 1 after the polls `previous` (the last poll) and `recent` (the last listed). */
    const pollListsAfter = (previous: SnapshotRecord, recent: SnapshotRecord[], missing: SnapshotRecord['missing'] = []) => {
      source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title: 'Acme' } });
      normalizer.normalize.mockReturnValueOnce({ listing: aListing('Acme'), hash: 'hash-1', missing, banner: null });
      states.update.mockResolvedValueOnce(aState(1, 'Acme'));
      snapshots.find.mockResolvedValueOnce([previous]).mockResolvedValueOnce(recent);
      states.find.mockResolvedValueOnce([aState(1, 'Kept')]);
    };

    it('keeps every field from the last listed poll when no run lacked one', async () => {
      pollListsAfter(aListedPoll(), [aListedPoll()]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.find).toHaveBeenCalledWith({ where: { id: { in: [1] } } });
      expect(normalizer.normalize).toHaveBeenCalledWith({
        raw: { title: 'Acme' },
        before: aListing('Kept'),
        keep: ALL_FIELDS,
      });
    });

    it('The run counts listed polls only', async () => {
      pollListsAfter(aListedPoll(), [aListedPoll()]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.find).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: expect.objectContaining({ status: 'POLLED', outcome: 'LISTED', id: { lt: 7n } }),
          limit: 1,
        }),
      );
    });

    it('drops a field every poll of the run lacked', async () => {
      pollListsAfter(aListedPoll(['TAGLINE']), [aListedPoll(['TAGLINE'])]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ keep: ['TITLE', 'DESCRIPTION', 'PRICE'] }));
    });

    it('A lacking field on the first poll', async () => {
      pollListsAfter(aListedPoll(), []);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(states.find).not.toHaveBeenCalled();
      expect(normalizer.normalize).toHaveBeenCalledWith({ raw: { title: 'Acme' }, before: null, keep: ALL_FIELDS });
    });

    it('fills nothing when the state of the last listed poll was deleted', async () => {
      pollListsAfter(aListedPoll(), [aListedPoll()]);
      states.find.mockReset();
      states.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ before: null }));
    });

    it('A lacking field across a delisting', async () => {
      pollListsAfter(aFinishedPoll({ outcome: 'NOT_LISTED' }), [aListedPoll([], 5n)]);
      beforeIsMarked(aState(1, 'Kept'));
      codeWrites('NOW_LISTED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ before: aListing('Kept'), keep: ALL_FIELDS }));
      expect(classifier.classify).toHaveBeenCalledWith({ listing: aListing('Acme'), before: aListing('Kept'), returned: true });
    });

    it('a not-listed poll does not break the run', async () => {
      pollListsAfter(aFinishedPoll({ outcome: 'NOT_LISTED' }), [aListedPoll(['TAGLINE'], 4n)]);
      beforeIsMarked(aState(1, 'Kept'));
      codeWrites('NOW_LISTED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ keep: ['TITLE', 'DESCRIPTION', 'PRICE'] }));
    });

    /** A poll whose field counts as removed after `removalPolls` listed polls in a row lack it. */
    const pollWithRemovalPolls = (removalPolls: number) =>
      new CompetitorPollImpl(
        { snapshots, states, summaries, classifier, transaction, source, normalizer, clock, logger, banners },
        { requestTimeoutSeconds: 10, deadlineSeconds: 60, retentionDays: 90, removalPolls },
      );

    it('reads as many listed polls as the run needs', async () => {
      pollListsAfter(aListedPoll(), [aListedPoll(), aListedPoll([], 5n)]);

      await pollWithRemovalPolls(3).poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.find).toHaveBeenNthCalledWith(2, expect.objectContaining({ limit: 2 }));
    });

    it('a whole poll inside the run keeps the field', async () => {
      pollListsAfter(aListedPoll(['TAGLINE']), [aListedPoll(['TAGLINE']), aListedPoll([], 5n)]);

      await pollWithRemovalPolls(3).poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ keep: ALL_FIELDS }));
    });

    it('drops a field when every poll of a run of 3 lacked it', async () => {
      const longRun = pollWithRemovalPolls(3);
      pollListsAfter(aListedPoll(['TAGLINE']), [aListedPoll(['TAGLINE']), aListedPoll(['TAGLINE'], 5n)]);

      await longRun.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ keep: ['TITLE', 'DESCRIPTION', 'PRICE'] }));
    });

    it('keeps every field while fewer listed polls than the run exist', async () => {
      pollListsAfter(aListedPoll(['TAGLINE']), [aListedPoll(['TAGLINE'])]);

      await pollWithRemovalPolls(3).poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ keep: ALL_FIELDS }));
    });

    it('keeps no field when one lacking poll counts as removed', async () => {
      pollListsAfter(aListedPoll(), [aListedPoll()]);

      await pollWithRemovalPolls(1).poll({ competitorId: 'acme-crm', onRateLimited });

      expect(normalizer.normalize).toHaveBeenCalledWith(expect.objectContaining({ keep: [] }));
    });

    it('A poll records what its answer lacked', async () => {
      pollListsAfter(aListedPoll(), [aListedPoll()], ['TAGLINE', 'PRICE']);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED', missing: ['TAGLINE', 'PRICE'] }));
    });

    it('records nothing for a not-listed poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
      snapshots.find.mockResolvedValueOnce([]);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'NOT_LISTED', missing: [] }));
    });
  });

  describe('the promo banner', () => {
    /** The source answers a listing that shows `banner`, found as the state the poll before had. */
    const sourceListsWithBanner = (banner: string | null) => {
      const state = aState(1, 'Acme');
      source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title: 'Acme', promoBanner: banner } });
      normalizer.normalize.mockReturnValueOnce({ listing: state.listing, hash: state.hash, missing: [], banner });
      states.update.mockResolvedValueOnce(state);
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
    };

    it('is marked seen at the start of the listed poll', async () => {
      sourceListsWithBanner('Spring sale');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(banners.see).toHaveBeenCalledWith({ competitorId: 'acme-crm', text: 'Spring sale', seenAt: POLL_START });
    });

    it('is marked seen on a changed poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title: 'Acme CRM', promoBanner: 'Spring sale' } });
      normalizer.normalize.mockReturnValueOnce({ listing: aListing('Acme CRM'), hash: 'hash-2', missing: [], banner: 'Spring sale' });
      states.update.mockResolvedValueOnce(aState(2, 'Acme CRM'));
      listedPollBefore(aFinishedPoll({ outcome: 'LISTED', stateId: 1 }));
      beforeIsMarked(aState(1, 'Acme'));
      codeWrites('PRICE_CHANGED');

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(banners.see).toHaveBeenCalledWith({ competitorId: 'acme-crm', text: 'Spring sale', seenAt: POLL_START });
    });

    it('is marked seen on the first poll', async () => {
      source.fetch.mockResolvedValueOnce({ kind: 'LISTED', raw: { title: 'Acme', promoBanner: 'Spring sale' } });
      normalizer.normalize.mockReturnValueOnce({ listing: aListing('Acme'), hash: 'hash-1', missing: [], banner: 'Spring sale' });
      states.update.mockResolvedValueOnce(aState(1, 'Acme'));
      noListedPollBefore();

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(banners.see).toHaveBeenCalledWith({ competitorId: 'acme-crm', text: 'Spring sale', seenAt: POLL_START });
    });

    it('No banner', async () => {
      sourceListsWithBanner(null);

      await poll.poll({ competitorId: 'acme-crm', onRateLimited });

      expect(banners.see).not.toHaveBeenCalled();
    });

    describe('Banners of other answers are not kept', () => {
      it('keeps none for a not-listed poll', async () => {
        source.fetch.mockResolvedValueOnce({ kind: 'NOT_LISTED' });
        noListedPollBefore();

        await poll.poll({ competitorId: 'acme-crm', onRateLimited });

        expect(banners.see).not.toHaveBeenCalled();
      });

      it('keeps none for a failed poll', async () => {
        source.fetch.mockResolvedValueOnce({ kind: 'FAILED', failure: 'TIMEOUT' });

        await poll.poll({ competitorId: 'acme-crm', onRateLimited });

        expect(banners.see).not.toHaveBeenCalled();
      });

      it('keeps none for a late answer of a poll that was already swept', async () => {
        sourceListsWithBanner('Spring sale');
        finishFindsThePollSwept();

        await poll.poll({ competitorId: 'acme-crm', onRateLimited });

        expect(banners.see).not.toHaveBeenCalled();
      });
    });

    it('A failed banner write leaves the poll stored', async () => {
      sourceListsWithBanner('Spring sale');
      banners.see.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.update).toHaveBeenCalledWith(finishedWith({ outcome: 'LISTED', stateId: 1 }));
      expect(logger.error).toHaveBeenCalledWith({
        message: 'Banner could not be stored',
        details: { competitorId: 'acme-crm', error: 'Error: database down' },
      });
    });
  });

  describe('a late answer', () => {
    it('does not finish a swept poll', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      noListedPollBefore();
      finishFindsThePollSwept();

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(snapshots.update).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith({
        message: 'Poll was already finished',
        details: { competitorId: 'acme-crm' },
      });
    });

    it('leaves the poll for the sweep when saving fails', async () => {
      sourceListsTitle('Acme', aState(1, 'Acme'));
      noListedPollBefore();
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
        missing: [],
        banner: null,
      });
      states.update.mockResolvedValueOnce(null);
      states.create.mockRejectedValueOnce(new Error('database down'));

      await expect(poll.poll({ competitorId: 'acme-crm', onRateLimited })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(snapshots.update).not.toHaveBeenCalled();
    });
  });
});
