import type { Listing } from '@competitor-pulse/contracts';
import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { DatabaseTransaction } from '../../domain/database/database-transaction.js';
import type { ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import {
  COMPARABLE_POLL,
  type SnapshotRecord,
  type SnapshotRepository,
} from '../../domain/snapshot/snapshot-repository.js';
import type { ChangeClassifier, ClassifyChangeClassifierRequest } from '../../domain/summary/change-classifier.js';
import type { ChangePromptBuilder } from '../../domain/summary/change-prompt-builder.js';
import type {
  ChangeSummaryRecord,
  ChangeSummaryRepository,
  SummarySource,
} from '../../domain/summary/change-summary-repository.js';
import type { LlmClient } from '../../domain/summary/llm-client.js';
import type { LlmDailyBudget } from '../../domain/summary/llm-daily-budget.js';
import type { SummarizerLoop } from '../../domain/summary/summarizer-loop.js';
import type { SummaryAnswerCheck } from '../../domain/summary/summary-answer-check.js';
import type { SummaryOutcome, SummaryRetryPolicy } from '../../domain/summary/summary-retry-policy.js';
import type { RateLimiter } from '../rate/rate-limiter.js';

export interface SummarizerLoopImplDeps {
  summaries: ChangeSummaryRepository;
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
  classifier: ChangeClassifier;
  promptBuilder: ChangePromptBuilder;
  llm: LlmClient;
  budget: LlmDailyBudget;
  answerCheck: SummaryAnswerCheck;
  retryPolicy: SummaryRetryPolicy;
  transaction: DatabaseTransaction;
  /** Spaces the calls and holds them all back after too many 429; the loop's own. */
  limiter: RateLimiter;
  clock: Clock;
  sleeper: Sleeper;
  logger: Logger;
}

export interface SummarizerLoopImplParams {
  /** Rows worked on at once. */
  concurrency: number;
  tickSeconds: number;
  /** How long a taken row is held before another take may have it. */
  leaseSeconds: number;
  /** A row taken with more attempts than this ends unavailable without a call. */
  maxAttempts: number;
  /** A change that waits at the cap longer than this is given up. */
  capMaxAgeHours: number;
  /** This many 429 in a row pause every call. */
  rateLimitStreak: number;
  rateLimitPauseSeconds: number;
}

/** What the work on one row came to. `text` and `source` are written only when the policy says DONE. */
interface Worked {
  outcome: SummaryOutcome;
  source: SummarySource | null;
  text?: string;
}

/** The poll behind a row: its listing, what it is compared with and the data the classifier needs. */
interface Change {
  listing: Listing | null;
  before: Listing | null;
  polledAt: Date;
  classify: ClassifyChangeClassifierRequest;
}

/** What `summarize` keeps for the write that follows, even when the work throws. */
interface Progress {
  polledAt: Date;
  /** The UTC day of the call reserved for this row; null until one is. */
  reservedDay: Date | null;
}

export class SummarizerLoopImpl implements SummarizerLoop {
  private running: Promise<void> | null = null;
  private stopped = false;
  private rateLimitedInARow = 0;

  constructor(
    private readonly d: SummarizerLoopImplDeps,
    private readonly p: SummarizerLoopImplParams,
  ) {}

  start(): void {
    this.stopped = false;
    this.running = this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.running;
    this.running = null;
  }

  async tick(): Promise<void> {
    const now = this.d.clock.now();
    const slots = this.takeSlots();
    if (slots === 0) {
      return;
    }
    const rows = await this.d.summaries.take({
      now,
      limit: slots,
      leaseUntil: new Date(now.getTime() + this.p.leaseSeconds * 1000),
    });
    const settled = await Promise.allSettled(rows.map((row) => this.summarize(row)));
    for (const result of settled) {
      if (result.status === 'rejected') {
        this.d.logger.error({ message: 'Summary could not be recorded', details: { error: String(result.reason) } });
      }
    }
    if (settled.some((result) => result.status === 'fulfilled' && result.value === 'CAP_REACHED')) {
      await this.parkQueue();
    }
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.tick();
      } catch (error) {
        this.d.logger.error({ message: 'Summarizer tick failed', details: { error: String(error) } });
      }
      await this.d.sleeper.sleep({ ms: this.p.tickSeconds * 1000 });
    }
  }

  /** The free slots the rate allows right now, at most the concurrency. */
  private takeSlots(): number {
    let slots = 0;
    while (slots < this.p.concurrency && this.d.limiter.tryAcquire()) {
      slots += 1;
    }
    return slots;
  }

  /** Works on a leased row and records how it went; resolves to the outcome kind. */
  private async summarize(row: ChangeSummaryRecord): Promise<SummaryOutcome['kind']> {
    const progress: Progress = { polledAt: this.d.clock.now(), reservedDay: null };
    let worked: Worked;
    try {
      worked = await this.work(row, progress);
    } catch (error) {
      this.d.logger.error({
        message: 'Summary work failed',
        details: { snapshotId: String(row.snapshotId), error: String(error) },
      });
      worked = { outcome: { kind: 'FAILED' }, source: row.source };
    }
    await this.record({ row, progress, worked });
    return worked.outcome.kind;
  }

  private async work(row: ChangeSummaryRecord, progress: Progress): Promise<Worked> {
    if (row.attempts > this.p.maxAttempts) {
      this.d.logger.error({ message: 'Summary taken over the attempt limit', details: { id: row.id } });
      return { outcome: { kind: 'FAILED' }, source: row.source };
    }
    const change = await this.load(row);
    progress.polledAt = change.polledAt;
    const classified = row.source === null ? this.d.classifier.classify(change.classify) : null;
    if (classified?.source === 'RULE') {
      return { outcome: { kind: 'USABLE' }, source: 'RULE' };
    }

    const now = this.d.clock.now();
    const { reserved, day } = await this.d.budget.reserve({ now });
    if (!reserved) {
      return { outcome: { kind: 'CAP_REACHED' }, source: 'LLM' };
    }
    progress.reservedDay = day;
    const answer = await this.d.llm.complete(this.d.promptBuilder.build({ before: change.before, after: change.listing }));
    if (answer.kind !== 'RATE_LIMITED') {
      this.rateLimitedInARow = 0;
    }
    if (answer.kind === 'FAILED') {
      this.d.logger.error({ message: 'LLM call failed', details: { snapshotId: String(row.snapshotId) } });
      return { outcome: { kind: 'FAILED' }, source: 'LLM' };
    }
    if (answer.kind === 'RATE_LIMITED') {
      this.countRateLimited();
      return { outcome: { kind: 'RATE_LIMITED', retryAfterSeconds: answer.retryAfterSeconds }, source: 'LLM' };
    }
    const checked = this.d.answerCheck.check({ text: answer.text, cutOff: answer.cutOff });
    if (checked.kind === 'UNUSABLE') {
      this.d.logger.info({ message: 'LLM answer dropped as unusable', details: { snapshotId: String(row.snapshotId) } });
      return { outcome: { kind: 'UNUSABLE' }, source: 'LLM' };
    }
    return { outcome: { kind: 'USABLE' }, source: 'LLM', text: checked.text };
  }

  /** The row's poll, the poll it is compared with and the listings the classifier and the prompt need. */
  private async load(row: ChangeSummaryRecord): Promise<Change> {
    const [found] = await this.d.snapshots.find({ where: { id: row.snapshotId }, limit: 1 });
    const snapshot = found!;
    const { competitorId } = snapshot;
    const [listedBefore, [previous]] = await Promise.all([
      this.d.snapshots.find({ where: { competitorId, status: 'POLLED', outcome: 'LISTED', id: { lt: snapshot.id } } }),
      this.d.snapshots.find({
        where: { ...COMPARABLE_POLL, competitorId, id: { lt: snapshot.id } },
        order: { by: 'id', direction: 'desc' },
        limit: 1,
      }),
    ]);
    const earlierIds = new Set(listedBefore.flatMap((poll) => (poll.stateId === null ? [] : [poll.stateId])));
    const stateIds = snapshot.stateId === null ? earlierIds : new Set([...earlierIds, snapshot.stateId]);
    const states = await this.d.states.find({ where: { id: { in: [...stateIds] } } });
    const listings = new Map(states.map((state) => [state.id, state.listing]));
    const listingOf = (poll: SnapshotRecord | null | undefined) =>
      poll?.stateId == null ? null : (listings.get(poll.stateId) ?? null);

    const lastListed = listingOf(listedBefore.at(-1));
    const returned = previous?.outcome === 'NOT_LISTED';
    const listing = listingOf(snapshot);
    return {
      listing,
      before: returned ? lastListed : listingOf(previous),
      polledAt: snapshot.fetchedAt ?? snapshot.createdAt,
      classify: {
        listing,
        previous: previous ? { outcome: returned ? 'NOT_LISTED' : 'LISTED', listing: listingOf(previous) } : null,
        lastListed,
        earlier: [...earlierIds].map((id) => listings.get(id)!),
      },
    };
  }

  private countRateLimited(): void {
    this.rateLimitedInARow += 1;
    if (this.rateLimitedInARow >= this.p.rateLimitStreak) {
      this.rateLimitedInARow = 0;
      this.d.limiter.pause({ seconds: this.p.rateLimitPauseSeconds });
      this.d.logger.error({ message: 'LLM rate limited in a row, calls paused' });
    }
  }

  /** Writes the policy's decision while the row still holds its lease; a failed or limited call goes back to the cap. */
  private async record(req: { row: ChangeSummaryRecord; progress: Progress; worked: Worked }): Promise<void> {
    const { row, progress, worked } = req;
    const decision = this.d.retryPolicy.decide({
      outcome: worked.outcome,
      attempts: row.attempts,
      polledAt: progress.polledAt,
      now: this.d.clock.now(),
    });
    const callNotCounted = worked.outcome.kind === 'FAILED' || worked.outcome.kind === 'RATE_LIMITED';
    await this.d.transaction.run({
      work: async () => {
        const updated = await this.d.summaries.update({
          where: { id: row.id, status: 'PENDING', nextAttemptAt: row.nextAttemptAt },
          data: {
            status: decision.status,
            attempts: decision.attempts,
            ...(decision.nextAttemptAt && { nextAttemptAt: decision.nextAttemptAt }),
            ...(worked.source && { source: worked.source }),
            ...(decision.status === 'DONE' && worked.text !== undefined && { text: worked.text }),
          },
        });
        if (updated === 0) {
          this.d.logger.info({ message: 'Summary outcome dropped, the lease ran out', details: { id: row.id } });
        }
        if (callNotCounted && progress.reservedDay) {
          await this.d.budget.release({ day: progress.reservedDay });
        }
      },
    });
  }

  /** The cap is reached: the other waiting changes wait for the next day or, when old, end at the cap. */
  private async parkQueue(): Promise<void> {
    const now = this.d.clock.now();
    const { nextAttemptAt } = this.d.retryPolicy.decide({
      outcome: { kind: 'CAP_REACHED' },
      attempts: 1,
      polledAt: now,
      now,
    });
    await this.d.summaries.park({
      now,
      olderThan: new Date(now.getTime() - this.p.capMaxAgeHours * 3600 * 1000),
      waitUntil: nextAttemptAt!,
    });
  }
}
