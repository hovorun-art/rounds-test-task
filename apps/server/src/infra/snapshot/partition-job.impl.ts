import { UtcDaysImpl, type Clock, type Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { PartitionJob } from '../../domain/snapshot/partition-job.js';
import type { SnapshotPartitions } from '../../domain/snapshot/snapshot-partitions.js';

export interface PartitionJobImplDeps {
  partitions: SnapshotPartitions;
  clock: Clock;
  sleeper: Sleeper;
  logger: Logger;
}

export interface PartitionJobImplParams {
  /** The days of polls kept. */
  retentionDays: number;
  /** The days after today that always have a partition. */
  daysAhead: number;
  /** A run that fails is tried this many times before it waits for the next midnight. */
  maxAttempts: number;
  /** The pause after the first failure; it doubles after each next one. */
  backoffSeconds: number;
}

/** A wait is slept in steps this long, so a stop never waits for the whole of it. */
const WAIT_STEP_MS = 1000;

export class PartitionJobImpl implements PartitionJob {
  private readonly days = new UtcDaysImpl();
  private running: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly d: PartitionJobImplDeps,
    private readonly p: PartitionJobImplParams,
  ) {}

  start(): void {
    this.stopped = false;
    this.running = this.runEveryMidnight();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.running;
    this.running = null;
  }

  async run(): Promise<void> {
    for (let attempt = 1; attempt <= this.p.maxAttempts; attempt++) {
      try {
        await this.keepPartitions();
        return;
      } catch (error) {
        this.d.logger.error({ message: 'Partition run failed', details: { attempt, error: String(error) } });
      }
      if (attempt < this.p.maxAttempts) {
        await this.waitUntil(new Date(this.d.clock.now().getTime() + this.p.backoffSeconds * 1000 * 2 ** (attempt - 1)));
      }
      if (this.stopped) {
        return;
      }
    }
  }

  private async runEveryMidnight(): Promise<void> {
    while (!this.stopped) {
      await this.run();
      await this.waitUntil(this.days.nextMidnight({ time: this.d.clock.now() }));
    }
  }

  private async keepPartitions(): Promise<void> {
    const now = this.d.clock.now();
    const retentionStart = this.days.before({ time: now, days: this.p.retentionDays });
    const { made } = await this.d.partitions.makeDays({ today: now, daysAhead: this.p.daysAhead });
    const { expired } = await this.d.partitions.expireDays({ before: retentionStart });
    const states = await this.d.partitions.deleteUnusedStates({ before: retentionStart });
    const banners = await this.d.partitions.deleteOldBanners({ before: retentionStart });
    this.d.logger.info({
      message: 'Partitions kept',
      details: { made, expired, statesDeleted: states.deleted, bannersDeleted: banners.deleted },
    });
  }

  private async waitUntil(time: Date): Promise<void> {
    while (!this.stopped && this.d.clock.now() < time) {
      await this.d.sleeper.sleep({ ms: Math.min(WAIT_STEP_MS, time.getTime() - this.d.clock.now().getTime()) });
    }
  }
}
