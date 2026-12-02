import type { Listing } from '@competitor-pulse/contracts';
import type { SnapshotRecord } from '../snapshot/snapshot-repository.js';
import type { ClassifyChangeClassifierRequest } from './change-classifier.js';

export interface ReadChangeHistoryRequest {
  /** The changed polls, with the state each one found (a poll still being finished does not carry it yet). */
  changes: { snapshot: SnapshotRecord; stateId: number | null }[];
}

/** The context of each change by its snapshot id. */
export type ReadChangeHistoryResponse = Map<bigint, ChangeContext>;

/** What is known about one changed poll. */
export interface ChangeContext {
  /** The changed poll's listing; null when it was not listed. */
  listing: Listing | null;
  /** What the change is compared with: the poll before, or after a delisting the last listing before it. */
  before: Listing | null;
  classify: ClassifyChangeClassifierRequest;
}

/** The listings around changed polls, in a fixed number of reads whatever the number of polls. */
export interface ChangeHistory {
  read(req: ReadChangeHistoryRequest): Promise<ReadChangeHistoryResponse>;
}

export const CHANGE_HISTORY = Symbol('ChangeHistory');
