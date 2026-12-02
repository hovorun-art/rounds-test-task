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

  /**
   * The limiter gives a slot for each row and the take returns the rows. Each row is the change of `AFTER` over
   * `BEFORE`: the rows are worked on at once, so the reads answer by their filter, not in turn.
   */
  const takeRows = (...rows: ChangeSummaryRecord[]) => {
    for (let slot = 0; slot < rows.length; slot += 1) {
      limiter.tryAcquire.mockReturnValueOnce(true);
    }
    limiter.tryAcquire.mockReturnValueOnce(false);
    summaries.take.mockResolvedValueOnce(rows);
    snapshots.find.mockImplementation(async (req) => {
      const { id, outcome } = req.where as { id?: bigint | { lt: bigint }; outcome?: string };
      if (typeof id === 'bigint') {
        return [aPoll({ id })];
      }
      return [aPoll({ id: outcome === 'LISTED' ? 8n : 9n, stateId: 1, changed: false })];
    });
    states.find.mockImplementation(async () => [
      { id: 1, competitorId: 'acme-crm', hash: 'a', listing: BEFORE },
      { id: 2, competitorId: 'acme-crm', hash: 'b', listing: AFTER },
    ]);
  };

  /** What the policy decides for the next outcome, and the write of it going through. */
  const decide = (decision: DecideSummaryRetryPolicyResponse) => {
    retryPolicy.decide.mockReturnValueOnce(decision);
    transaction.run.mockImplementationOnce(({ work }) => work());
    summaries.update.mockResolvedValueOnce(1);
  };

  const answer = (response: CompleteLlmClientResponse) => {
    promptBuilder.build.mockReturnValueOnce({ system: 'system', user: 'user' });
    budget.reserve.mockResolvedValueOnce({ reserved: true, day: DAY });
    llm.complete.mockResolvedValueOnce(response);
  };

  const THE_LEASE = { id: 1, status: 'PENDING', nextAttemptAt: LEASE_UNTIL };

  describe('an answer', () => {
    it('Usable answer is the summary', async () => {
      takeRows(aRow());
      answer({ kind: 'ANSWER', text: ' A new tagline. ', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'A new tagline.' });
      decide({ status: 'DONE', attempts: 1, nextAttemptAt: null });

      await loop.tick();

      expect(summaries.update).toHaveBeenCalledWith({
        where: THE_LEASE,
        data: { status: 'DONE', attempts: 1, source: 'LLM', text: 'A new tagline.' },
      });
    });

    it('One call covers the whole change', async () => {
      takeRows(aRow());
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      decide({ status: 'DONE', attempts: 1, nextAttemptAt: null });

      await loop.tick();

      expect(promptBuilder.build).toHaveBeenCalledWith({ before: BEFORE, after: AFTER });
      expect(llm.complete).toHaveBeenCalledTimes(1);
      expect(llm.complete).toHaveBeenCalledWith({ system: 'system', user: 'user' });
    });

    it('An unusable answer ends the summary and keeps the call counted', async () => {
      takeRows(aRow());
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
      takeRows(aRow());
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
    });

    it('Unavailable after the last attempt', async () => {
      takeRows(aRow({ attempts: 3 }));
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
      takeRows(aRow());
      answer({ kind: 'FAILED' });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });

      await loop.tick();

      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'LLM call failed' }));
    });

    it('An error thrown while working is a failed attempt', async () => {
      takeRows(aRow());
      budget.reserve.mockResolvedValueOnce({ reserved: true, day: DAY });
      promptBuilder.build.mockImplementationOnce(() => {
        throw new Error('boom');
      });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });

      await loop.tick();

      expect(retryPolicy.decide).toHaveBeenCalledWith(expect.objectContaining({ outcome: { kind: 'FAILED' } }));
      expect(llm.complete).not.toHaveBeenCalled();
    });
  });

  describe('too many requests', () => {
    it('429 waits as told', async () => {
      const retryAt = new Date('2026-12-02T10:00:30.000Z');
      takeRows(aRow({ attempts: 2 }));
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
      for (let row = 0; row < 3; row += 1) {
        answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
        decide({ status: 'PENDING', attempts: 0, nextAttemptAt: MIDNIGHT });
      }

      await loop.tick();

      expect(limiter.pause).toHaveBeenCalledTimes(1);
      expect(limiter.pause).toHaveBeenCalledWith({ seconds: 3600 });
    });

    it('An answer between two 429 starts the count again', async () => {
      takeRows(aRow({ id: 1 }), aRow({ id: 2, snapshotId: 11n }), aRow({ id: 3, snapshotId: 12n }));
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      answer({ kind: 'FAILED' });
      answer({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
      for (let row = 0; row < 3; row += 1) {
        decide({ status: 'PENDING', attempts: 0, nextAttemptAt: MIDNIGHT });
      }

      await loop.tick();

      expect(limiter.pause).not.toHaveBeenCalled();
    });
  });

  describe('the daily cap', () => {
    it('Cap reached waits for the next day', async () => {
      takeRows(aRow({ attempts: 2 }));
      budget.reserve.mockResolvedValueOnce({ reserved: false, day: DAY });
      decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });
      retryPolicy.decide.mockReturnValueOnce({ status: 'PENDING', attempts: 0, nextAttemptAt: MIDNIGHT });
      summaries.park.mockResolvedValueOnce({ capReached: 0, waiting: 0 });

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
      takeRows(aRow());
      budget.reserve.mockResolvedValueOnce({ reserved: false, day: DAY });
      decide({ status: 'CAP_REACHED', attempts: 0, nextAttemptAt: null });
      retryPolicy.decide.mockReturnValueOnce({ status: 'PENDING', attempts: 0, nextAttemptAt: MIDNIGHT });
      summaries.park.mockResolvedValueOnce({ capReached: 0, waiting: 0 });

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
      takeRows(aRow({ source: null }));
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
      takeRows(aRow({ source: null }));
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

    it('Oldest first', async () => {
      takeRows(aRow({ id: 1, snapshotId: 10n }), aRow({ id: 2, snapshotId: 11n }));
      const asked: string[] = [];
      for (const user of ['older', 'newer']) {
        promptBuilder.build.mockReturnValueOnce({ system: 'system', user });
        budget.reserve.mockResolvedValueOnce({ reserved: true, day: DAY });
        llm.complete.mockImplementationOnce(async (req) => {
          asked.push(req.user);
          return { kind: 'FAILED' };
        });
        decide({ status: 'PENDING', attempts: 1, nextAttemptAt: MIDNIGHT });
      }

      await loop.tick();

      expect(summaries.take).toHaveBeenCalledWith({ now: NOW, limit: 2, leaseUntil: LEASE_UNTIL });
      expect(asked).toEqual(['older', 'newer']);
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
      takeRows(aRow());
      answer({ kind: 'ANSWER', text: 'x', cutOff: false });
      answerCheck.check.mockReturnValueOnce({ kind: 'USABLE', text: 'x' });
      retryPolicy.decide.mockReturnValueOnce({ status: 'DONE', attempts: 1, nextAttemptAt: null });
      transaction.run.mockImplementationOnce(({ work }) => work());
      summaries.update.mockResolvedValueOnce(0);

      await loop.tick();

      expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('dropped') }));
    });
  });

  describe('free slots', () => {
    it('makes no take when the rate gives no slot', async () => {
      limiter.tryAcquire.mockReturnValueOnce(false);

      await loop.tick();

      expect(summaries.take).not.toHaveBeenCalled();
    });
  });
});
