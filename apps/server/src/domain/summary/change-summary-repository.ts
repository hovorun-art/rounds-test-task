import type { ChangeKind, SummaryStatus } from '@competitor-pulse/contracts';

export type SummarySource = 'RULE' | 'LLM';

export interface ChangeSummaryRecord {
  id: number;
  snapshotId: bigint;
  /** The poll's start, copied: with `snapshotId` it names the poll in its day partition. */
  snapshotCreatedAt: Date;
  /** The listing the change is compared with; null for a first listing. */
  beforeStateId: number | null;
  /** The listing the poll found; null for a delisting. */
  afterStateId: number | null;
  /** What code wrote; empty for an LLM summary. */
  kinds: ChangeKind[];
  /** Who writes the summary: code, or the LLM (an answer or a reused one). */
  source: SummarySource | null;
  status: SummaryStatus;
  /** The LLM's text; only on an `LLM` row that is `DONE`. */
  text: string | null;
  attempts: number;
  /** When a `PENDING` row may be taken; while it is leased, when the lease runs out. */
  nextAttemptAt: Date;
}

export interface CreateChangeSummaryRepositoryRequest {
  snapshotId: bigint;
  /** The poll's start, copied: with `snapshotId` it names the poll in its day partition. */
  snapshotCreatedAt: Date;
  beforeStateId?: number | null;
  afterStateId?: number | null;
  kinds?: ChangeKind[];
  source: SummarySource;
  status: 'PENDING' | 'DONE';
  /** A reused LLM text, with `DONE`. */
  text?: string;
}
/** Null when the poll already has a row. */
export type CreateChangeSummaryRepositoryResponse = ChangeSummaryRecord | null;

export interface FindChangeSummaryRepositoryRequest {
  where: {
    snapshotId?: bigint | { in: bigint[] };
    status?: SummaryStatus;
    source?: SummarySource;
    beforeStateId?: number | null;
    afterStateId?: number | null;
  };
  /** Left out, every match. */
  limit?: number;
}
/** The rows that are not deleted and match, by id ascending. */
export type FindChangeSummaryRepositoryResponse = ChangeSummaryRecord[];

export interface UpdateChangeSummaryRepositoryRequest {
  where: {
    id: number;
    /** The row is changed only while it is still `PENDING`. */
    status: 'PENDING';
    /** The lease the caller was given by `take`; the row is changed only while it still holds it. */
    nextAttemptAt: Date;
  };
  data: {
    source?: SummarySource;
    status?: SummaryStatus;
    text?: string;
    attempts?: number;
    nextAttemptAt?: Date;
  };
}
/** The number of rows changed; 0 when the row no longer holds that lease. */
export type UpdateChangeSummaryRepositoryResponse = number;

export interface TakeChangeSummaryRepositoryRequest {
  now: Date;
  /** At most this many rows, the free slots of the summarizer. */
  limit: number;
  /** The new `nextAttemptAt` of every row taken. */
  leaseUntil: Date;
}
/** The rows taken, oldest poll first, as they are after the take (`attempts` counted, lease set). */
export type TakeChangeSummaryRepositoryResponse = ChangeSummaryRecord[];

export interface ParkChangeSummaryRepositoryRequest {
  now: Date;
  /** A waiting row whose poll started before this ends `CAP_REACHED`. */
  olderThan: Date;
  /** The rest wait until this time. */
  waitUntil: Date;
}
export interface ParkChangeSummaryRepositoryResponse {
  capReached: number;
  waiting: number;
}

/**
 * The change_summaries table. Beyond plain CRUD, `take` and `park` are one statement each over every row they touch
 * (joined to snapshots and competitors), so the calls of a tick stay fixed whatever the queue.
 */
export interface ChangeSummaryRepository {
  create(req: CreateChangeSummaryRepositoryRequest): Promise<CreateChangeSummaryRepositoryResponse>;
  find(req: FindChangeSummaryRepositoryRequest): Promise<FindChangeSummaryRepositoryResponse>;
  update(req: UpdateChangeSummaryRepositoryRequest): Promise<UpdateChangeSummaryRepositoryResponse>;
  /**
   * Leases the oldest `PENDING` rows due now (`nextAttemptAt` passed) of tracked competitors, skipping rows another
   * process holds, and counts an attempt on each.
   */
  take(req: TakeChangeSummaryRepositoryRequest): Promise<TakeChangeSummaryRepositoryResponse>;
  /** At the cap: parks the `PENDING` rows with source `LLM` that are due and not leased, of tracked competitors. */
  park(req: ParkChangeSummaryRepositoryRequest): Promise<ParkChangeSummaryRepositoryResponse>;
}

export const CHANGE_SUMMARY_REPOSITORY = Symbol('ChangeSummaryRepository');
