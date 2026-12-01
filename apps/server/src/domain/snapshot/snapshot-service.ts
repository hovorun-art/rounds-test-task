import type { LastPoll, PricePointList, SnapshotList } from '@competitor-pulse/contracts';

export interface ListSnapshotServiceRequest {
  competitorId: string;
  before?: Date;
  changed?: true;
}
/** A page of 100 finished polls, newest first. */
export type ListSnapshotServiceResponse = SnapshotList;

export interface PricesSnapshotServiceRequest {
  competitorId: string;
}
export type PricesSnapshotServiceResponse = PricePointList;

export interface LastPollsSnapshotServiceRequest {
  competitorIds: string[];
}
/** Only the competitors that have a finished poll. */
export type LastPollsSnapshotServiceResponse = { competitorId: string; lastPoll: LastPoll }[];

/** The kept polls of the tracked competitors. */
export interface SnapshotService {
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  list(req: ListSnapshotServiceRequest): Promise<ListSnapshotServiceResponse>;
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  prices(req: PricesSnapshotServiceRequest): Promise<PricesSnapshotServiceResponse>;
  lastPolls(req: LastPollsSnapshotServiceRequest): Promise<LastPollsSnapshotServiceResponse>;
}

export const SNAPSHOT_SERVICE = Symbol('SnapshotService');
