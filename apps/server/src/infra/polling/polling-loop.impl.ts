import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { CompetitorPoll } from '../../domain/polling/competitor-poll.js';
import type { PollingLoop } from '../../domain/polling/polling-loop.js';
import type { SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';

export interface PollingLoopImplDeps {
  competitors: CompetitorRepository;
  snapshots: SnapshotRepository;
  poll: CompetitorPoll;
  clock: Clock;
  sleeper: Sleeper;
  logger: Logger;
}

export interface PollingLoopImplParams {
  intervalSeconds: number;
  requestsPerSecond: number;
  deadlineSeconds: number;
  stuckMarginSeconds: number;
}

/** How often the loop looks for competitors that are due. */
const TICK_MS = 1000;

export class PollingLoopImpl implements PollingLoop {
  private running: Promise<void> | null = null;
  private stopped = false;
  /** The earliest time of the next request, whatever its competitor. */
  private nextRequestAt = 0;
  /** No request is sent before this time (a 429 sets it). */
  private pausedUntil = 0;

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
      await this.waitForRequestSlot();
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
    for (const stuck of await this.d.snapshots.findPolling({ startedBefore })) {
      await this.d.snapshots.finish({
        id: stuck.id,
        fetchedAt: now,
        outcome: 'FAILED',
        failure: 'INTERRUPTED',
        stateId: null,
        changed: false,
      });
    }
  }

  /** Tracked, no poll in progress and none started within the interval; never polled first, then the longest waiting. */
  private async findDueCompetitors(): Promise<string[]> {
    const dueBefore = this.d.clock.now().getTime() - this.p.intervalSeconds * 1000;
    const competitors = await this.d.competitors.find({ where: {} });
    const startedAt = new Map(
      (await this.d.snapshots.findLatestStarts()).map((start) => [start.competitorId, start.startedAt.getTime()]),
    );
    const inProgress = new Set((await this.d.snapshots.findPolling({})).map((poll) => poll.competitorId));
    return competitors
      .map((competitor) => competitor.id)
      .filter((id) => !inProgress.has(id) && (startedAt.get(id) ?? 0) <= dueBefore)
      .sort((a, b) => (startedAt.get(a) ?? 0) - (startedAt.get(b) ?? 0));
  }

  /** Waits for the pause of a 429 and the spacing of the rate, then takes the next request time. */
  private async waitForRequestSlot(): Promise<void> {
    for (;;) {
      const now = this.d.clock.now().getTime();
      const slot = Math.max(this.nextRequestAt, this.pausedUntil);
      if (slot <= now) {
        this.nextRequestAt = now + 1000 / this.p.requestsPerSecond;
        return;
      }
      await this.d.sleeper.sleep({ ms: slot - now });
    }
  }

  private async pause(retryAfterSeconds: number): Promise<void> {
    this.pausedUntil = Math.max(this.pausedUntil, this.d.clock.now().getTime() + retryAfterSeconds * 1000);
    await this.waitForRequestSlot();
  }
}
