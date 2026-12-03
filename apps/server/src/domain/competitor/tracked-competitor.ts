export interface RequireTrackedCompetitorRequest {
  id: string;
}
export type RequireTrackedCompetitorResponse = void;

/** Says whether a competitor is tracked now, for the features that read its data. */
export interface TrackedCompetitor {
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  require(req: RequireTrackedCompetitorRequest): Promise<RequireTrackedCompetitorResponse>;
}

export const TRACKED_COMPETITOR = Symbol('TrackedCompetitor');
