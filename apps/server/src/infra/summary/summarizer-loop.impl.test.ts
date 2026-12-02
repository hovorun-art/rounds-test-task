import type { Listing } from '@competitor-pulse/contracts';
import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { DatabaseTransaction } from '../../domain/database/database-transaction.js';
import type { ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangePromptBuilder } from '../../domain/summary/change-prompt-builder.js';
import type { ChangeSummaryRecord, ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';
import type { CompleteLlmClientResponse, LlmClient } from '../../domain/summary/llm-client.js';
import type { LlmDailyBudget } from '../../domain/summary/llm-daily-budget.js';
import type { SummaryAnswerCheck } from '../../domain/summary/summary-answer-check.js';
import type {
  DecideSummaryRetryPolicyResponse,
  SummaryRetryPolicy,
} from '../../domain/summary/summary-retry-policy.js';
import type { RateLimiter } from '../rate/rate-limiter.js';
import { SummarizerLoopImpl } from './summarizer-loop.impl.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const POLLED_AT = new Date('2026-12-02T09:00:00.000Z');
const LEASE_UNTIL = new Date('2026-12-02T10:00:30.000Z');
const DAY = new Date('2026-12-02T00:00:00.000Z');
const MIDNIGHT = new Date('2026-12-03T00:00:00.000Z');

const aListing = (fields: Partial<Listing> = {}): Listing => ({
  title: 'Acme CRM',
  tagline: 'CRM for small teams',
  description: 'Tracks deals.',
  price: { text: '$49/mo', amount: 49, currency: 'USD', period: 'MONTH' },
  ...fields,
});
const BEFORE = aListing();
const AFTER = aListing({ tagline: 'The CRM that closes deals' });

const aRow = (fields: Partial<ChangeSummaryRecord> = {}): ChangeSummaryRecord => ({
  id: 1,
  snapshotId: 10n,
  source: 'LLM',
  status: 'PENDING',
  text: null,
  attempts: 1,
  nextAttemptAt: LEASE_UNTIL,
  ...fields,
});

const aPoll = (fields: Partial<SnapshotRecord>): SnapshotRecord => ({
  id: 10n,
  competitorId: 'acme-crm',
  status: 'POLLED',
  createdAt: POLLED_AT,
  fetchedAt: POLLED_AT,
  outcome: 'LISTED',
  failure: null,
  stateId: 2,
  changed: true,
  ...fields,
});

describe('SummarizerLoopImpl', () => {
  const summaries = mockDeep<ChangeSummaryRepository>();
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  const classifier = mockDeep<ChangeClassifier>();
  const promptBuilder = mockDeep<ChangePromptBuilder>();
  const llm = mockDeep<LlmClient>();
  const budget = mockDeep<LlmDailyBudget>();
  const answerCheck = mockDeep<SummaryAnswerCheck>();
  const retryPolicy = mockDeep<SummaryRetryPolicy>();
  const transaction = mockDeep<DatabaseTransaction>();
  const limiter = mockDeep<RateLimiter>();
  const sleeper = mockDeep<Sleeper>();
  const logger = mockDeep<Logger>();
  const clock: Clock = { now: () => NOW };
  let loop: SummarizerLoopImpl;

  beforeEach(() => {
    [summaries, snapshots, states, classifier, promptBuilder, llm, budget, answerCheck, retryPolicy].forEach((mock) =>
      mockReset(mock),
    );
    [transaction, limiter, sleeper, logger].forEach((mock) => mockReset(mock));
    loop = new SummarizerLoopImpl(
      {
        summaries,
        snapshots,
        states,
        classifier,
        promptBuilder,
        llm,
        budget,
        answerCheck,
        retryPolicy,
        transaction,
        limiter,
        clock,
        sleeper,
        logger,
      },
      {
        concurrency: 4,
        tickSeconds: 5,
        leaseSeconds: 30,
        maxAttempts: 3,
        capMaxAgeHours: 24,
        rateLimitStreak: 3,
        rateLimitPauseSeconds: 3600,
      },
    );
  });

  /** The limiter gives a slot for each row, the take returns the rows and the poll behind each one is read. */
  const takeRows = (...rows: ChangeSummaryRecord[]) => {
    rows.forEach(() => limiter.tryAcquire.mockReturnValueOnce(true));
    limiter.tryAcquire.mockReturnValueOnce(false);
    summaries.take.mockResolvedValueOnce(rows);
    rows.forEach((row) => snapshots.find.mockResolvedValueOnce([aPoll({ id: row.snapshotId })]));
  };

  /**
   * The reads that follow for one row, in the order the loop makes them: the listed poll 8 before the change, the poll
   * before the change (`previous`, by default a listed poll 9) and the states. Each row's change is `AFTER` over `BEFORE`.
   */
  const readsBefore = (previous: Partial<SnapshotRecord> = { id: 9n, stateId: 1, changed: false }) => {
    snapshots.find.mockResolvedValueOnce([aPoll({ id: 8n, stateId: 1, changed: false })]);
    snapshots.find.mockResolvedValueOnce([aPoll(previous)]);
    states.find.mockResolvedValueOnce([
      { id: 1, competitorId: 'acme-crm', hash: 'a', listing: BEFORE },
      { id: 2, competitorId: 'acme-crm', hash: 'b', listing: AFTER },
    ]);
  };

  const takeRow = (row: ChangeSummaryRecord, previous?: Partial<SnapshotRecord>) => {
    takeRows(row);
    readsBefore(previous);
  };

  /** What the policy decides for the next outcome, and the write of it going through. */
  const decide = (decision: DecideSummaryRetryPolicyResponse) => {
    retryPolicy.decide.mockReturnValueOnce(decision);
    transaction.run.mockImplementationOnce(({ work }) => work());
    summaries.update.mockResolvedValueOnce(1);
  };

  /** A decision the test does not look at. */
  const ANY_DECISION: DecideSummaryRetryPolicyResponse = { status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT };
  const anyDecision = () => decide(ANY_DECISION);

  /** The queue parked at the cap waits until midnight. */
  const parkTheQueueUntilMidnight = () => {
    retryPolicy.decide.mockReturnValueOnce({ status: 'PENDING', attempts: 0, nextAttemptAt: MIDNIGHT });
    summaries.park.mockResolvedValueOnce({ capReached: 0, waiting: 0 });
  };

  const answer = (response: CompleteLlmClientResponse) => {
    promptBuilder.build.mockReturnValueOnce({ system: 'system', user: 'user' });
    budget.reserve.mockResolvedValueOnce({ reserved: true, day: DAY });
    llm.complete.mockResolvedValueOnce(response);
  };

  const THE_LEASE = { id: 1, status: 'PENDING', nextAttemptAt: LEASE_UNTIL };

  describe('an answer', () => {
    it('Usable answer is the summary', async () => {
      takeRow(aRow());
      answer({ kind: 'ANSWER', text: ' A new tagline. ', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'A new tagline.' });
      decide({ status: 'DONE', attempts: 1, nextAttemptAt: null });

      await loop.tick();

      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'DONE', attempts: 1, source: 'LLM', text: 'A new tagline.' },
      });
      expect(summaries.park).not.toHaveBeenCalled();
      expect(budget.release).not.toHaveBeenCalled();
      expect(classifier.classify).not.toHaveBeenCalled();
    });

    it('A cut-off answer is checked as cut off', async () => {
      takeRow(aRow());
      answer({ kind: 'ANSWER', text: ' A new tag', cutOff: true });
      answerCheck.check.mockReturnValueOnce({ kind: 'UNUSABLE' });
      anyDecision();

      await loop.tick();

      expect(answerCheck.check).toHaveBeenCalledWith({ text: ' A new tag', cutOff: true });
    });

    it('One call covers the whole change', async () => {
      takeRow(aRow());
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      anyDecision();

      await loop.tick();

      expect(promptBuilder.build).toHaveBeenCalledWith({ before: BEFORE, after: AFTER });
      expect(llm.complete).toHaveBeenCalledTimes(1);
      expect(llm.complete).toHaveBeenCalledWith({ system: 'system', user: 'user' });
    });

    it('An unusable answer ends the summary and keeps the call counted', async () => {
      takeRow(aRow());
      answer({ kind: 'ANSWER', text: '   ', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'UNUSABLE' });
      decide({ status: 'UNUSABLE', attempts: 1, nextAttemptAt: null });

      await loop.tick();

      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'UNUSABLE', attempts: 1, source: 'LLM' },
      });
      expect(budget.release).not.toHaveBeenCalled();
    });
  });

  describe('a failed call', () => {
    it('Retry after a failure', async () => {
      const retryAt = new Date('2026-12-02T10:01:00.000Z');
      takeRow(aRow());
      answer({ kind: 'FAILED' });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: retryAt });

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenCalledWith({
        outcome: { kind: 'FAILED' },
        attempts: 1,
        polledAt: POLLED_AT,
        now: NOW,
      });
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'PENDING', attempts: 1, nextAttemptAt: retryAt, source: 'LLM' },
      });
      expect(budget.release).toHaveBeenCalledWith({ day: DAY });
      expect(summaries.park).not.toHaveBeenCalled();
    });

    it('Timeout is a failure', async () => {
      takeRow(aRow());
      answer({ kind: 'FAILED' });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });

      await loop.tick();

      expect(summaries.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'PENDING', attempts: 1 }) }),
      );
      expect(budget.release).toHaveBeenCalledWith({ day: DAY });
    });

    it('Unavailable after the last attempt', async () => {
      takeRow(aRow({ attempts: 3 }));
      answer({ kind: 'FAILED' });
      decide({ status: 'UNAVAILABLE', attempts: 3, nextAttemptAt: null });

      await loop.tick();

      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'UNAVAILABLE', attempts: 3, source: 'LLM' },
      });
      expect(budget.release).toHaveBeenCalledTimes(1);
    });

    it('Wrong key is a failure', async () => {
      takeRow(aRow());
      answer({ kind: 'FAILED' });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });

      await loop.tick();

      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'LLM call failed' }));
      expect(retryPolicy.decide).toHaveBeenCalledWith(expect.objectContaining({ outcome: { kind: 'FAILED' } }));
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT, source: 'LLM' },
      });
      expect(budget.release).toHaveBeenCalledWith({ day: DAY });
    });

    it('An error thrown after the call was reserved is a failed attempt and gives the call back', async () => {
      takeRow(aRow());
      budget.reserve.mockResolvedValueOnce({ reserved: true, day: DAY });
      promptBuilder.build.mockImplementationOnce(() => {
        throw new Error('boom');
      });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenCalledWith(expect.objectContaining({ outcome: { kind: 'FAILED' } }));
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT, source: 'LLM' },
      });
      expect(llm.complete).not.toHaveBeenCalled();
      expect(budget.release).toHaveBeenCalledWith({ day: DAY });
    });

    it('An error thrown before a call was reserved is a failed attempt and gives nothing back', async () => {
      takeRows(aRow({ source: null }));
      snapshots.find.mockRejectedValueOnce(new Error('database down'));
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenCalledWith(expect.objectContaining({ outcome: { kind: 'FAILED' } }));
      expect(budget.release).not.toHaveBeenCalled();
    });
  });

  describe('too many requests', () => {
    it('429 waits as told', async () => {
      const retryAt = new Date('2026-12-02T10:00:30.000Z');
      takeRow(aRow({ attempts: 2 }));
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: retryAt });

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenCalledWith({
        outcome: { kind: 'RATE_LIMITED', retryAfterSeconds: 30 },
        attempts: 2,
        polledAt: POLLED_AT,
        now: NOW,
      });
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'PENDING', attempts: 1, nextAttemptAt: retryAt, source: 'LLM' },
      });
      expect(budget.release).toHaveBeenCalledWith({ day: DAY });
    });

    it('429 in a row pauses all calls', async () => {
      takeRows(aRow({ id: 1, snapshotId: 10n }), aRow({ id: 2, snapshotId: 11n }), aRow({ id: 3, snapshotId: 12n }));
      readsBefore();
      readsBefore();
      readsBefore();
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      anyDecision();
      anyDecision();
      anyDecision();

      await loop.tick();

      expect(limiter.pause).toHaveBeenCalledTimes(1);
      expect(limiter.pause).toHaveBeenCalledWith({ seconds: 3600 });
    });

    it('An answer between two 429 starts the count again', async () => {
      takeRows(aRow({ id: 1 }), aRow({ id: 2, snapshotId: 11n }), aRow({ id: 3, snapshotId: 12n }));
      readsBefore();
      readsBefore();
      readsBefore();
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'FAILED' });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      anyDecision();
      anyDecision();
      anyDecision();

      await loop.tick();

      expect(limiter.pause).not.toHaveBeenCalled();
    });

    it('429 in a row counts across ticks', async () => {
      takeRows(aRow({ id: 1, snapshotId: 10n }), aRow({ id: 2, snapshotId: 11n }));
      readsBefore();
      readsBefore();
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      anyDecision();
      anyDecision();
      await loop.tick();
      takeRow(aRow({ id: 3, snapshotId: 12n }));
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      anyDecision();

      await loop.tick();

      expect(limiter.pause).toHaveBeenCalledTimes(1);
    });

    it('The count starts again after a pause', async () => {
      takeRows(aRow({ id: 1, snapshotId: 10n }), aRow({ id: 2, snapshotId: 11n }), aRow({ id: 3, snapshotId: 12n }));
      readsBefore();
      readsBefore();
      readsBefore();
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      anyDecision();
      anyDecision();
      anyDecision();
      await loop.tick();
      takeRows(aRow({ id: 4, snapshotId: 13n }), aRow({ id: 5, snapshotId: 14n }), aRow({ id: 6, snapshotId: 15n }));
      readsBefore();
      readsBefore();
      readsBefore();
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      anyDecision();
      anyDecision();
      anyDecision();

      await loop.tick();

      expect(limiter.pause).toHaveBeenCalledTimes(2);
    });
  });

  describe('the daily cap', () => {
    it('Cap reached waits for the next day', async () => {
      takeRow(aRow({ attempts: 2 }));
      budget.reserve.mockResolvedValueOnce({ reserved: false, day: DAY });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });
      parkTheQueueUntilMidnight();

      await loop.tick();

      expect(llm.complete).not.toHaveBeenCalled();
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT, source: 'LLM' },
      });
      expect(summaries.park).toHaveBeenCalledWith({
        now: NOW,
        olderThan: new Date('2026-12-01T10:00:00.000Z'),
        waitUntil: MIDNIGHT,
      });
    });

    it('Old change gives up at the cap', async () => {
      takeRow(aRow());
      budget.reserve.mockResolvedValueOnce({ reserved: false, day: DAY });
      decide({ status: 'CAP_REACHED', attempts: 0, nextAttemptAt: null });
      parkTheQueueUntilMidnight();

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenNthCalledWith(1, {
        outcome: { kind: 'CAP_REACHED' },
        attempts: 1,
        polledAt: POLLED_AT,
        now: NOW,
      });
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'CAP_REACHED', attempts: 0, source: 'LLM' },
      });
    });

    it('Code-covered change is not given up', async () => {
      takeRow(aRow({ source: null }));
      classifier.classify.mockReturnValueOnce({ source: 'RULE', kinds: ['PRICE_CHANGED'] });
      decide({ status: 'DONE', attempts: 1, nextAttemptAt: null });

      await loop.tick();

      expect(budget.reserve).not.toHaveBeenCalled();
      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'DONE', attempts: 1, source: 'RULE' },
      });
    });

    it('A row with no source that needs the LLM is classified and asked', async () => {
      takeRow(aRow({ source: null }));
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      decide({ status: 'DONE', attempts: 1, nextAttemptAt: null });

      await loop.tick();

      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'DONE', attempts: 1, source: 'LLM', text: 'x' },
      });
    });

    it('A row with no source after a listed poll is classified against it', async () => {
      takeRow(aRow({ source: null }));
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      anyDecision();

      await loop.tick();

      expect(classifier.classify).toHaveBeenCalledWith({
        listing: AFTER,
        previous: { outcome: 'LISTED', listing: BEFORE },
        lastListed: BEFORE,
        earlier: [BEFORE],
      });
    });

    it('Return from a delisting is compared with the last listing before it', async () => {
      takeRow(aRow({ source: null }), { id: 9n, outcome: 'NOT_LISTED', stateId: null, changed: true });
      classifier.classify.mockReturnValueOnce({ source: 'LLM' });
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      anyDecision();

      await loop.tick();

      expect(classifier.classify).toHaveBeenCalledWith({
        listing: AFTER,
        previous: { outcome: 'NOT_LISTED', listing: null },
        lastListed: BEFORE,
        earlier: [BEFORE],
      });
      expect(promptBuilder.build).toHaveBeenCalledWith({ before: BEFORE, after: AFTER });
    });
  });

  describe('a row that keeps crashing', () => {
    it('A row that keeps crashing ends', async () => {
      takeRows(aRow({ attempts: 4 }));
      decide({ status: 'UNAVAILABLE', attempts: 4, nextAttemptAt: null });

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: { kind: 'FAILED' }, attempts: 4 }),
      );
      expect(summaries.update).toHaveBeenCalledWith({
        where: { id: 1, status: 'PENDING', nextAttemptAt: LEASE_UNTIL },
        data: { status: 'UNAVAILABLE', attempts: 4, source: 'LLM' },
      });
      expect(llm.complete).not.toHaveBeenCalled();
      expect(budget.reserve).not.toHaveBeenCalled();
    });

    it('An outcome for a row whose lease ran out is dropped', async () => {
      takeRow(aRow());
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      retryPolicy.decide.mockReturnValueOnce({ status: 'DONE', attempts: 1, nextAttemptAt: null });
      transaction.run.mockImplementationOnce(({ work }) => work());
      summaries.update.mockResolvedValueOnce(0);

      await loop.tick();

      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('dropped') }));
    });
  });

  describe('a row that cannot be recorded', () => {
    it('does not stop the write of the other rows', async () => {
      takeRows(aRow({ id: 1 }), aRow({ id: 2, snapshotId: 11n }));
      readsBefore();
      readsBefore();
      answer({ kind: 'FAILED' });
      answer({ kind: 'FAILED' });
      retryPolicy.decide.mockReturnValueOnce(ANY_DECISION);
      transaction.run.mockRejectedValueOnce(new Error('database down'));
      anyDecision();

      await loop.tick();

      expect(logger.error).toHaveBeenCalledWith({
        message: 'Summary could not be recorded',
        details: { error: 'Error: database down' },
      });
      expect(summaries.update).toHaveBeenCalledTimes(1);
      expect(summaries.update).toHaveBeenCalledWith(expect.objectContaining({ where: { ...THE_LEASE, id: 2 } }));
    });
  });

  describe('free slots', () => {
    it('takes no more rows than the concurrency', async () => {
      limiter.tryAcquire
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true);
      summaries.take.mockResolvedValueOnce([]);

      await loop.tick();

      expect(summaries.take).toHaveBeenCalledWith({ now: NOW, limit: 4, leaseUntil: LEASE_UNTIL });
      expect(limiter.tryAcquire).toHaveBeenCalledTimes(4);
    });

    it('makes no take when the rate gives no slot', async () => {
      limiter.tryAcquire.mockReturnValueOnce(false);

      await loop.tick();

      expect(summaries.take).not.toHaveBeenCalled();
    });
  });

  describe('start and stop', () => {
    /** The next sleep of the loop never ends until `release` is called; `reached` resolves when it starts. */
    const holdNextSleep = () => {
      let release: () => void = () => undefined;
      let reached: () => void = () => undefined;
      const sleepStarted = new Promise<void>((resolve) => (reached = resolve));
      sleeper.sleep.mockImplementationOnce(() => {
        reached();
        return new Promise<void>((resolve) => (release = resolve));
      });
      return { sleepStarted, release: () => release() };
    };

    it('logs a tick that throws, sleeps the tick time and goes on', async () => {
      limiter.tryAcquire.mockImplementationOnce(() => {
        throw new Error('limiter broke');
      });
      const sleep = holdNextSleep();

      loop.start();
      await sleep.sleepStarted;
      const stopping = loop.stop();
      sleep.release();
      await stopping;

      expect(logger.error).toHaveBeenCalledWith({
        message: 'Summarizer tick failed',
        details: { error: 'Error: limiter broke' },
      });
      expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 5000 });
    });

    it('waits for the running tick when stopped', async () => {
      const events: string[] = [];
      let finishTake: () => void = () => undefined;
      let takeStarted: () => void = () => undefined;
      const takeWasStarted = new Promise<void>((resolve) => (takeStarted = resolve));
      limiter.tryAcquire.mockReturnValueOnce(true).mockReturnValueOnce(false);
      summaries.take.mockImplementationOnce(async () => {
        takeStarted();
        await new Promise<void>((resolve) => (finishTake = resolve));
        events.push('take finished');
        return [];
      });
      sleeper.sleep.mockResolvedValueOnce(undefined);

      loop.start();
      await takeWasStarted;
      const stopping = loop.stop();
      finishTake();
      await stopping;
      events.push('stopped');

      expect(events).toEqual(['take finished', 'stopped']);
      expect(summaries.take).toHaveBeenCalledTimes(1);
    });
  });
});
