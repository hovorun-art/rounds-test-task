/** Keeps the day partitions of the polls: makes the days ahead and deletes what passed the retention. */
export interface PartitionJob {
  /** Runs at once, then at every UTC midnight. */
  start(): void;
  /** Stops waiting and resolves when the run in progress is over. */
  stop(): Promise<void>;
  /**
   * One run: makes the missing days ahead, deletes the expired days, the listing states nothing uses and the banners last seen before the retention. A failed run
   * is retried after a growing pause up to the configured attempts; the last failure is logged, not thrown.
   */
  run(): Promise<void>;
}

export const PARTITION_JOB = Symbol('PartitionJob');
