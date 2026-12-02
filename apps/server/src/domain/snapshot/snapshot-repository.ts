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

export interface SnapshotWhere {
  id?: bigint | { lt?: bigint; gte?: bigint; in?: bigint[] };
  competitorId?: string | { in: string[] };
  status?: SnapshotRecord['status'];
  outcome?: PollOutcome | { not: PollOutcome };
  changed?: boolean;
  createdAt?: Date | { lt?: Date; gt?: Date; gte?: Date };
  fetchedAt?: { lt?: Date };
}

export interface CreateSnapshotRepositoryRequest {
  competitorId: string;
  /** The poll's start by the poller's clock, stored as its `createdAt`. */
  startedAt: Date;
}
/** The new poll, POLLING; null when the competitor is not tracked: a removed one is never polled. */
export type CreateSnapshotRepositoryResponse = SnapshotRecord | null;

export type FindSnapshotRepositoryRequest =
  | {
      where: SnapshotWhere;
      /** Left out, by id ascending. Ordering by `fetchedAt` or `createdAt` breaks ties by id in the same direction. */
      order?: { by: 'id' | 'fetchedAt' | 'createdAt'; direction: 'asc' | 'desc' };
      /** Left out, every match. */
      limit?: number;
    }
  | {
      where: (
        | { competitorId: { in: string[] } }
        /** One read per anchor: the competitor's polls older than `idLt`; two anchors of a competitor are read apart. */
        | { anchors: { competitorId: string; idLt: bigint }[] }
      ) & {
        /** Left out, every kept poll; named, only the polls started at or after it, so the read touches only those days. */
        createdAt?: { gte: Date };
        status?: SnapshotRecord['status'];
        changed?: true;
        outcome?: { not: PollOutcome };
      };
      /** The newest matches by id of each competitor or anchor, in one query whatever their number. */
      newestPerCompetitor: true;
      /** Matches per competitor or anchor. */
      limit: number;
      /** `asc` reads the oldest matches instead of the newest; left out, `desc`. */
      direction?: 'asc' | 'desc';
    };
/** The polls that are not deleted and match. */
export type FindSnapshotRepositoryResponse = SnapshotRecord[];

/** What a poll gets when it finishes. */
export interface SnapshotFinish {
  status: 'POLLED';
  fetchedAt: Date;
  outcome: PollOutcome;
  failure: FailureReason | null;
  stateId: number | null;
  changed: boolean;
}

export interface UpdateSnapshotRepositoryRequest {
  where: SnapshotWhere;
  data: SnapshotFinish;
}
/** The number of polls changed; 0 when none matched, e.g. the poll was no longer POLLING. */
export type UpdateSnapshotRepositoryResponse = number;

export interface CountSnapshotRepositoryRequest {
  where: SnapshotWhere;
}
export type CountSnapshotRepositoryResponse = number;

/**
 * The snapshots table (one row per poll), partitioned by the day of `createdAt`: plain CRUD; polls are deleted only
 * with their day. A read of many polls names a `createdAt` bound so it touches only the days that can hold them.
 */
export interface SnapshotRepository {
  create(req: CreateSnapshotRepositoryRequest): Promise<CreateSnapshotRepositoryResponse>;
  find(req: FindSnapshotRepositoryRequest): Promise<FindSnapshotRepositoryResponse>;
  update(req: UpdateSnapshotRepositoryRequest): Promise<UpdateSnapshotRepositoryResponse>;
  count(req: CountSnapshotRepositoryRequest): Promise<CountSnapshotRepositoryResponse>;
}

export const SNAPSHOT_REPOSITORY = Symbol('SnapshotRepository');

/** The finished polls a new poll is compared with: every one but FAILED. */
export const COMPARABLE_POLL = { status: 'POLLED', outcome: { not: 'FAILED' } } as const satisfies SnapshotWhere;
