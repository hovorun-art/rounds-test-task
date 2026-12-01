import type { FailureReason, PollOutcome } from '@competitor-pulse/contracts';

export interface SnapshotRecord {
  id: bigint;
  competitorId: string;
  status: 'POLLING' | 'POLLED';
  /** The poll's start. */
  createdAt: Date;
  /** When the poll finished; null while POLLING. */
  fetchedAt: Date | null;
  outcome: PollOutcome | null;
  failure: FailureReason | null;
  stateId: number | null;
  changed: boolean | null;
}

export interface AddSnapshotRepositoryRequest {
  competitorId: string;
  /** The poll's start by the poller's clock, stored as its `createdAt`. */
  startedAt: Date;
}
/** The new poll, POLLING. */
export type AddSnapshotRepositoryResponse = SnapshotRecord;

export interface FinishSnapshotRepositoryRequest {
  id: bigint;
  fetchedAt: Date;
  outcome: PollOutcome;
  failure: FailureReason | null;
  stateId: number | null;
  changed: boolean;
}
/** False when the poll was no longer POLLING, so it was left as it was. */
export type FinishSnapshotRepositoryResponse = boolean;

/** The start of the newest poll of each competitor that has one. */
export type FindLatestStartsSnapshotRepositoryResponse = { competitorId: string; startedAt: Date }[];

export interface FindPollingSnapshotRepositoryRequest {
  /** Only polls started before this time; left out, every poll in progress. */
  startedBefore?: Date;
}
export type FindPollingSnapshotRepositoryResponse = SnapshotRecord[];

export interface ListSnapshotRepositoryRequest {
  competitorId: string;
  /** Only polls finished before this time. */
  before?: Date;
  changed?: true;
  /** Left out, every poll. */
  limit?: number;
  /** Default NEWEST. */
  order?: 'NEWEST' | 'OLDEST';
}
/** Finished polls (not POLLING) of one competitor. */
export type ListSnapshotRepositoryResponse = SnapshotRecord[];

export interface FindPreviousSnapshotRepositoryRequest {
  competitorId: string;
  /** Left out, the newest. */
  beforeId?: bigint;
}
/** The last finished poll that is not FAILED, before the given poll. */
export type FindPreviousSnapshotRepositoryResponse = SnapshotRecord | null;

export interface FindFirstSnapshotRepositoryRequest {
  competitorId: string;
}
/** The first finished poll that is not FAILED. */
export type FindFirstSnapshotRepositoryResponse = SnapshotRecord | null;

export interface FindLastSnapshotRepositoryRequest {
  competitorIds: string[];
}
/** The newest finished poll of each competitor that has one. */
export type FindLastSnapshotRepositoryResponse = SnapshotRecord[];

export interface CountNotListedSnapshotRepositoryRequest {
  competitorId: string;
  /** Counts from this poll on, itself included. */
  fromId: bigint;
}
/** The finished NOT_LISTED polls of the competitor from the given poll on. */
export type CountNotListedSnapshotRepositoryResponse = number;

/** The snapshots table (one row per poll): plain reads and writes. */
export interface SnapshotRepository {
  add(req: AddSnapshotRepositoryRequest): Promise<AddSnapshotRepositoryResponse>;
  finish(req: FinishSnapshotRepositoryRequest): Promise<FinishSnapshotRepositoryResponse>;
  findLatestStarts(): Promise<FindLatestStartsSnapshotRepositoryResponse>;
  findPolling(req: FindPollingSnapshotRepositoryRequest): Promise<FindPollingSnapshotRepositoryResponse>;
  list(req: ListSnapshotRepositoryRequest): Promise<ListSnapshotRepositoryResponse>;
  findPrevious(req: FindPreviousSnapshotRepositoryRequest): Promise<FindPreviousSnapshotRepositoryResponse>;
  findFirst(req: FindFirstSnapshotRepositoryRequest): Promise<FindFirstSnapshotRepositoryResponse>;
  findLast(req: FindLastSnapshotRepositoryRequest): Promise<FindLastSnapshotRepositoryResponse>;
  countNotListed(req: CountNotListedSnapshotRepositoryRequest): Promise<CountNotListedSnapshotRepositoryResponse>;
}

export const SNAPSHOT_REPOSITORY = Symbol('SnapshotRepository');
