import { DAY_MS } from '@competitor-pulse/kernel';
import { createHash } from 'node:crypto';
import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { CompetitorPoll } from '../../domain/polling/competitor-poll.js';
import type { PollingLoop } from '../../domain/polling/polling-loop.js';
import type {
  AddPollingScheduleRequest,
  AddPollingScheduleResponse,
  PollingSchedule,
  RemovePollingScheduleRequest,
  RemovePollingScheduleResponse,
} from '../../domain/polling/polling-schedule.js';
import type { SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { WaitingRateLimiter } from '../rate/rate-limiter.js';

export interface PollingLoopImplDeps {
  competitors: CompetitorRepository;
  snapshots: SnapshotRepository;
  poll: CompetitorPoll;
  /** Spaces the requests to the source and holds them back after a 429; the loop's own. */
  limiter: WaitingRateLimiter;
  clock: Clock;
  sleeper: Sleeper;
  logger: Logger;
}

export interface PollingLoopImplParams {
  intervalSeconds: number;
  deadlineSeconds: number;
  stuckMarginSeconds: number;
  /** This instance polls the ids that hash to `instanceIndex` of `instanceCount`. */
  instanceIndex: number;
  instanceCount: number;
  maxInFlight: number;
  /** How often the schedule is loaded again, with the sweep of the stuck polls. */
  refreshSeconds: number;
  reportSeconds: number;
  /** The rate of this instance: the source's rate divided by the instance count. */
  requestsPerSecond: number;
}

/** The longest sleep, so an added competitor and a stop are noticed. */
const IDLE_MAX_MS = 1000;

/** What the schedule holds of a competitor. */
interface ScheduleEntry {
  /** The start of its newest poll; 0 when it was never polled. */
  startedAt: number;
  /** Its newest poll, read at the last refresh, is still running (the sweep finishes it when stuck). */
  inProgress: boolean;
}

/**
 * Starts the most overdue competitor at every free request of the rate, without waiting for the polls in flight.
 * The schedule is in memory: loaded at start, refreshed every period, and updated at once by `add` and `remove`.
 */
export class PollingLoopImpl implements PollingLoop, PollingSchedule {
  private readonly schedule = new Map<string, ScheduleEntry>();
  /** One poll in progress per competitor, kept here because no unique index can span the daily partitions. */
  private readonly inFlight = new Map<string, Promise<void>>();
  private running: Promise<void> | null = null;
  private stopped = false;
  private nextRefreshAt = 0;
  private nextReportAt = 0;
  private reportedAt = 0;
  private requestsSent = 0;

  constructor(
    private readonly d: PollingLoopImplDeps,
    private readonly p: PollingLoopImplParams,
  ) {}

  start(): void {
    this.stopped = false;
    this.nextRefreshAt = 0;
    this.reportedAt = this.now();
    this.nextReportAt = this.reportedAt + this.p.reportSeconds * 1000;
    this.requestsSent = 0;
    this.running = this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.running;
    this.running = null;
    await Promise.all(this.inFlight.values());
  }

  async tick(): Promise<void> {
    const earlier = new Set(this.inFlight.values());
    await this.refresh();
    while (await this.startNext()) {
      // starts every competitor due now
    }
    await Promise.all([...this.inFlight.values()].filter((poll) => !earlier.has(poll)));
  }

  add(req: AddPollingScheduleRequest): AddPollingScheduleResponse {
    if (this.isOwn(req.competitorId) && !this.schedule.has(req.competitorId)) {
      this.schedule.set(req.competitorId, { startedAt: 0, inProgress: false });
    }
  }

  remove(req: RemovePollingScheduleRequest): RemovePollingScheduleResponse {
    this.schedule.delete(req.competitorId);
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.dispatch();
      } catch (error) {
        this.d.logger.error({ message: 'Polling tick failed', details: { error: String(error) } });
        await this.d.sleeper.sleep({ ms: IDLE_MAX_MS });
      }
    }
  }

  /** Starts one poll, or waits for what lets it start one: a free place in flight, or a competitor that is due. */
  private async dispatch(): Promise<void> {
    if (this.now() >= this.nextRefreshAt) {
      await this.refresh();
    }
    this.reportWhenDue();
    if (await this.startNext()) {
      return;
    }
    if (this.inFlight.size >= this.p.maxInFlight) {
      await Promise.race(this.inFlight.values());
    } else {
      await this.d.sleeper.sleep({ ms: this.idleMs() });
    }
  }

  /** Waits for the next free request of the rate, then starts the most overdue competitor; false when none can start. */
  private async startNext(): Promise<boolean> {
    if (this.inFlight.size >= this.p.maxInFlight || this.mostOverdue() === null) {
      return false;
    }
    await this.d.limiter.acquire();
    this.requestsSent += 1;
    // The schedule changes while the slot is awaited, so the competitor is chosen after it.
    const competitorId = this.mostOverdue();
    if (this.stopped || competitorId === null) {
      return false;
    }
    this.schedule.get(competitorId)!.startedAt = this.now();
    this.inFlight.set(competitorId, this.pollAndForget(competitorId));
    return true;
  }

  private async pollAndForget(competitorId: string): Promise<void> {
    try {
      await this.d.poll.poll({ competitorId, onRateLimited: (req) => this.pause(req.retryAfterSeconds) });
    } catch (error) {
      this.d.logger.error({ message: 'Poll failed', details: { competitorId, error: String(error) } });
    } finally {
      this.inFlight.delete(competitorId);
    }
  }

  /** The never polled first, then the longest waiting, among those due, with no poll in progress. */
  private mostOverdue(): string | null {
    const dueBefore = this.now() - this.p.intervalSeconds * 1000;
    let found: string | null = null;
    let foundStartedAt = Infinity;
    for (const [competitorId, entry] of this.schedule) {
      if (!this.isWaiting(competitorId, entry) || entry.startedAt > dueBefore || entry.startedAt >= foundStartedAt) {
        continue;
      }
      found = competitorId;
      foundStartedAt = entry.startedAt;
    }
    return found;
  }

  /** The time until the next competitor is due, a refresh or a report, but no more than the longest sleep. */
  private idleMs(): number {
    const now = this.now();
    let next = Math.min(IDLE_MAX_MS, this.nextRefreshAt - now, this.nextReportAt - now);
    for (const [competitorId, entry] of this.schedule) {
      if (this.isWaiting(competitorId, entry)) {
        next = Math.min(next, entry.startedAt + this.p.intervalSeconds * 1000 - now);
      }
    }
    return next;
  }

  private isWaiting(competitorId: string, entry: ScheduleEntry): boolean {
    return !entry.inProgress && !this.inFlight.has(competitorId);
  }

  /**
   * Finishes the stuck polls, then loads the competitors of this share with the start of their newest poll within the
   * recent days (none there: never polled, the most overdue). A start made meanwhile is kept, so a read taken before a
   * poll started does not make its competitor due again.
   */
  private async refresh(): Promise<void> {
    this.nextRefreshAt = this.now() + this.p.refreshSeconds * 1000;
    await this.finishStuckPolls();
    const tracked = (await this.d.competitors.find({ where: {} })).map((competitor) => competitor.id);
    const ids = tracked.filter((competitorId) => this.isOwn(competitorId));
    const newest =
      ids.length === 0
        ? []
        : await this.d.snapshots.find({
            where: {
              competitorId: { in: ids },
              createdAt: { gte: new Date(this.now() - this.p.intervalSeconds * 1000 - DAY_MS) },
            },
            newestPerCompetitor: true,
            limit: 1,
          });
    const newestOf = new Map(newest.map((poll) => [poll.competitorId, poll]));
    const kept = new Set(ids);
    for (const competitorId of this.schedule.keys()) {
      if (!kept.has(competitorId)) {
        this.schedule.delete(competitorId);
      }
    }
    for (const competitorId of ids) {
      const poll = newestOf.get(competitorId);
      this.schedule.set(competitorId, {
        startedAt: Math.max(this.schedule.get(competitorId)?.startedAt ?? 0, poll?.createdAt.getTime() ?? 0),
        inProgress: poll?.status === 'POLLING',
      });
    }
  }

  private async finishStuckPolls(): Promise<void> {
    const now = this.d.clock.now();
    const startedBefore = new Date(now.getTime() - (this.p.deadlineSeconds + this.p.stuckMarginSeconds) * 1000);
    await this.d.snapshots.update({
      where: { status: 'POLLING', createdAt: { lt: startedBefore } },
      data: {
        status: 'POLLED',
        fetchedAt: now,
        outcome: 'FAILED',
        failure: 'INTERRUPTED',
        stateId: null,
        changed: false,
      },
    });
  }

  private reportWhenDue(): void {
    const now = this.now();
    if (now < this.nextReportAt) {
      return;
    }
    this.d.logger.info({
      message: 'Polling budget',
      details: {
        requestsSent: this.requestsSent,
        budget: Math.round(((now - this.reportedAt) / 1000) * this.p.requestsPerSecond),
        cycleSeconds: Math.max(this.p.intervalSeconds, Math.ceil(this.schedule.size / this.p.requestsPerSecond)),
        mostOverdue: this.longestWaiting(),
      },
    });
    this.reportedAt = now;
    this.nextReportAt = now + this.p.reportSeconds * 1000;
    this.requestsSent = 0;
  }

  /** The competitor whose last poll started longest ago, with the seconds it is past its interval; null seconds: never polled. */
  private longestWaiting(): { competitorId: string; overdueSeconds: number | null } | null {
    let found: { competitorId: string; startedAt: number } | null = null;
    for (const [competitorId, entry] of this.schedule) {
      if (found === null || entry.startedAt < found.startedAt) {
        found = { competitorId, startedAt: entry.startedAt };
      }
    }
    if (found === null) {
      return null;
    }
    const waitedSeconds = (this.now() - found.startedAt) / 1000;
    return {
      competitorId: found.competitorId,
      overdueSeconds: found.startedAt === 0 ? null : Math.max(0, Math.round(waitedSeconds - this.p.intervalSeconds)),
    };
  }

  private isOwn(competitorId: string): boolean {
    const share = createHash('sha1').update(competitorId).digest().readUInt32BE(0) % this.p.instanceCount;
    return share === this.p.instanceIndex;
  }

  private now(): number {
    return this.d.clock.now().getTime();
  }

  private async pause(retryAfterSeconds: number): Promise<void> {
    this.d.limiter.pause({ seconds: retryAfterSeconds });
    await this.d.limiter.acquire();
    this.requestsSent += 1;
  }
}
