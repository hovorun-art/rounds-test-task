import type { CurrentListing, LastChange, LastPoll, PricePointList, SnapshotList } from '@competitor-pulse/contracts';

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

export interface CurrentSnapshotServiceRequest {
  competitorId: string;
}
export type CurrentSnapshotServiceResponse = CurrentListing;

export interface LastPollsSnapshotServiceRequest {
  competitorIds: string[];
}
/** Only the competitors that have a finished poll. */
export type LastPollsSnapshotServiceResponse = { competitorId: string; lastPoll: LastPoll }[];

export interface LastChangesSnapshotServiceRequest {
  competitorIds: string[];
}
/** Only the competitors that have a changed poll. */
export type LastChangesSnapshotServiceResponse = { competitorId: string; lastChange: LastChange }[];

/** The kept polls of the tracked competitors. */
export interface SnapshotService {
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  list(req: ListSnapshotServiceRequest): Promise<ListSnapshotServiceResponse>;
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  prices(req: PricesSnapshotServiceRequest): Promise<PricesSnapshotServiceResponse>;
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  current(req: CurrentSnapshotServiceRequest): Promise<CurrentSnapshotServiceResponse>;
  lastPolls(req: LastPollsSnapshotServiceRequest): Promise<LastPollsSnapshotServiceResponse>;
  lastChanges(req: LastChangesSnapshotServiceRequest): Promise<LastChangesSnapshotServiceResponse>;
}

export const SNAPSHOT_SERVICE = Symbol('SnapshotService');
