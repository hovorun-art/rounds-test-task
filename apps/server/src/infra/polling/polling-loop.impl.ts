import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { CompetitorPoll } from '../../domain/polling/competitor-poll.js';
import type { PollingLoop } from '../../domain/polling/polling-loop.js';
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
}

/** How often the loop looks for competitors that are due. */
const TICK_MS = 1000;

export class PollingLoopImpl implements PollingLoop {
  private running: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly d: PollingLoopImplDeps,
    private readonly p: PollingLoopImplParams,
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
    await this.finishStuckPolls();
    const polls: Promise<void>[] = [];
    for (const competitorId of await this.findDueCompetitors()) {
      await this.d.limiter.acquire();
      if (this.stopped) {
        break;
      }
      polls.push(this.d.poll.poll({ competitorId, onRateLimited: (req) => this.pause(req.retryAfterSeconds) }));
    }
    await Promise.all(polls);
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.tick();
      } catch (error) {
        this.d.logger.error({ message: 'Polling tick failed', details: { error: String(error) } });
      }
      await this.d.sleeper.sleep({ ms: TICK_MS });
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

  /**
   * Tracked, no poll in progress and none started within the interval; never polled first, then the longest waiting.
   * A competitor has at most one poll in progress and it is its newest, so its newest poll answers all of it.
   */
  private async findDueCompetitors(): Promise<string[]> {
    const competitors = await this.d.competitors.find({ where: {} });
    if (competitors.length === 0) {
      return [];
    }
    const dueBefore = this.d.clock.now().getTime() - this.p.intervalSeconds * 1000;
    const newest = await this.d.snapshots.find({
      where: { competitorId: { in: competitors.map((competitor) => competitor.id) } },
      newestPerCompetitor: true,
      limit: 1,
    });
    const newestOf = new Map(newest.map((poll) => [poll.competitorId, poll]));
    const latestStart = (competitorId: string) => newestOf.get(competitorId)?.createdAt.getTime() ?? 0;
    return competitors
      .map((competitor) => competitor.id)
      .filter((id) => newestOf.get(id)?.status !== 'POLLING' && latestStart(id) <= dueBefore)
      .sort((a, b) => latestStart(a) - latestStart(b));
  }

  private async pause(retryAfterSeconds: number): Promise<void> {
    this.d.limiter.pause({ seconds: retryAfterSeconds });
    await this.d.limiter.acquire();
  }
}
