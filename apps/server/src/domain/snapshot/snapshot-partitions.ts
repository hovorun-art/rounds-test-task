export interface MakeDaysSnapshotPartitionsRequest {
  /** Any time of the first UTC day to have a partition. */
  today: Date;
  /** The days after `today` that get one too. */
  daysAhead: number;
}
/** The UTC days (`YYYY-MM-DD`) whose partition was missing and is made now. */
export interface MakeDaysSnapshotPartitionsResponse {
  made: string[];
}

export interface ExpireDaysSnapshotPartitionsRequest {
  /** Every UTC day that ends at or before this time is deleted, with its polls and their summaries. */
  before: Date;
}
/** The UTC days (`YYYY-MM-DD`) deleted. */
export interface ExpireDaysSnapshotPartitionsResponse {
  expired: string[];
}

export interface DeleteUnusedStatesSnapshotPartitionsRequest {
  /** Only the listing states last used before this time are candidates. */
  before: Date;
}
export interface DeleteUnusedStatesSnapshotPartitionsResponse {
  deleted: number;
}

export interface DeleteOldBannersSnapshotPartitionsRequest {
  /** The banners last seen before this time are deleted. */
  before: Date;
}
export interface DeleteOldBannersSnapshotPartitionsResponse {
  deleted: number;
}

/**
 * The day partitions of the polls and what goes with an expired day. Every method holds the one lock that only one
 * server process has, and a lock it cannot get in a short time fails with an error.
 */
export interface SnapshotPartitions {
  /** Makes every missing day from `today` to `today` + `daysAhead`. */
  makeDays(req: MakeDaysSnapshotPartitionsRequest): Promise<MakeDaysSnapshotPartitionsResponse>;
  /** One transaction per day: its summaries are deleted, then its partition is detached and dropped. */
  expireDays(req: ExpireDaysSnapshotPartitionsRequest): Promise<ExpireDaysSnapshotPartitionsResponse>;
  /** Deletes, in batches, the listing states last used before `before` that no kept poll or summary uses. */
  deleteUnusedStates(
    req: DeleteUnusedStatesSnapshotPartitionsRequest,
  ): Promise<DeleteUnusedStatesSnapshotPartitionsResponse>;
  /** Deletes the banners last seen before `before`; a banner a poll marks seen meanwhile is kept. */
  deleteOldBanners(req: DeleteOldBannersSnapshotPartitionsRequest): Promise<DeleteOldBannersSnapshotPartitionsResponse>;
}

export const SNAPSHOT_PARTITIONS = Symbol('SnapshotPartitions');
