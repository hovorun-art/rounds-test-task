import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { DatabaseTransaction } from '../../domain/database/database-transaction.js';
import type { SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeContext, ChangeHistory } from '../../domain/summary/change-history.js';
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
import type { SlotRateLimiter } from '../rate/rate-limiter.js';

export interface SummarizerLoopImplDeps {
  summaries: ChangeSummaryRepository;
  snapshots: SnapshotRepository;
  history: ChangeHistory;
  classifier: ChangeClassifier;
  promptBuilder: ChangePromptBuilder;
  llm: LlmClient;
  budget: LlmDailyBudget;
  answerCheck: SummaryAnswerCheck;
  retryPolicy: SummaryRetryPolicy;
  transaction: DatabaseTransaction;
  /** Spaces the calls and holds them all back after too many 429; the loop's own. */
  limiter: SlotRateLimiter;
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

/** The poll behind a row: when it finished and the listings around it. */
interface Change extends ChangeContext {
  polledAt: Date;
}

/** What `summarize` keeps for the write that follows, even when the work throws. */
interface Progress {
  polledAt: Date;
  /** The UTC day of the call reserved for this row; null until one is. */
  reservedDay: Date | null;
}

export class SummarizerLoopImpl implements SummarizerLoop {
  private running: Promise<void> | null = null;
  /** The ticks still working on their rows; a tick starts while the earlier ones wait for their calls. */
  private readonly ticks = new Set<Promise<void>>();
  /** Slots held by the ticks that are working. */
  private inFlight = 0;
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
    const slots = Math.min(this.p.concurrency - this.inFlight, this.d.limiter.available());
    if (slots <= 0) {
      return;
    }
    const rows = await this.takeRows(slots);
    this.inFlight += rows.length;
    try {
      await this.work(rows);
    } finally {
      this.inFlight -= rows.length;
    }
  }

  /** Leases up to `slots` due rows, one rate slot each; the slots are held while the take runs. */
  private async takeRows(slots: number): Promise<ChangeSummaryRecord[]> {
    this.inFlight += slots;
    try {
      const now = this.d.clock.now();
      const taken = await this.d.summaries.take({
        now,
        limit: slots,
        leaseUntil: new Date(now.getTime() + this.p.leaseSeconds * 1000),
      });
      return taken.filter(() => this.d.limiter.tryAcquire());
    } finally {
      this.inFlight -= slots;
    }
  }

  /** Works on the rows at once. */
  private async work(rows: ChangeSummaryRecord[]): Promise<void> {
    const changes = this.load(rows.filter((row) => row.attempts <= this.p.maxAttempts));
    const settled = await Promise.allSettled(rows.map((row) => this.summarize(row, changes)));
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
      this.startTick();
      await this.d.sleeper.sleep({ ms: this.p.tickSeconds * 1000 });
    }
    await Promise.all(this.ticks);
  }

  private startTick(): void {
    const tick: Promise<void> = this.tick()
      .catch((error) => this.d.logger.error({ message: 'Summarizer tick failed', details: { error: String(error) } }))
      .finally(() => this.ticks.delete(tick));
    this.ticks.add(tick);
  }

  /** Works on a leased row and records how it went; resolves to the outcome kind, null when the row's poll is gone. */
  private async summarize(
    row: ChangeSummaryRecord,
    changes: Promise<Map<bigint, Change>>,
  ): Promise<SummaryOutcome['kind'] | null> {
    const progress: Progress = { polledAt: this.d.clock.now(), reservedDay: null };
    let worked: Worked | null;
    try {
      worked = await this.workOn({ row, changes, progress });
    } catch (error) {
      this.d.logger.error({
        message: 'Summary work failed',
        details: { snapshotId: String(row.snapshotId), error: String(error) },
      });
      worked = { outcome: { kind: 'FAILED' }, source: row.source };
    }
    if (worked === null) {
      return null;
    }
    await this.record({ row, progress, worked });
    return worked.outcome.kind;
  }

  /** Resolves to null when the poll was deleted with its summary since the take: there is nothing to work on or write. */
  private async workOn(req: {
    row: ChangeSummaryRecord;
    changes: Promise<Map<bigint, Change>>;
    progress: Progress;
  }): Promise<Worked | null> {
    const { row, progress } = req;
    if (row.attempts > this.p.maxAttempts) {
      this.d.logger.error({ message: 'Summary taken over the attempt limit', details: { id: row.id } });
      return { outcome: { kind: 'FAILED' }, source: row.source };
    }
    const change = (await req.changes).get(row.snapshotId);
    if (!change) {
      return null;
    }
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

  /** The polls behind the rows and their listings, read within the days of the rows: a fixed number of reads. */
  private async load(rows: ChangeSummaryRecord[]): Promise<Map<bigint, Change>> {
    if (rows.length === 0) {
      return new Map();
    }
    const startedAt = rows.map((row) => row.snapshotCreatedAt.getTime());
    const polls = await this.d.snapshots.find({
      where: {
        id: { in: rows.map((row) => row.snapshotId) },
        createdAt: { gte: new Date(Math.min(...startedAt)), lt: new Date(Math.max(...startedAt) + 1) },
      },
    });
    const contexts = await this.d.history.read({
      changes: polls.map((snapshot) => ({ snapshot, stateId: snapshot.stateId })),
    });
    return new Map(
      polls.map((poll) => [poll.id, { ...contexts.get(poll.id)!, polledAt: poll.fetchedAt ?? poll.createdAt }]),
    );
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
    await this.d.summaries.park({ now, ...this.d.retryPolicy.atCap({ now }) });
  }
}
