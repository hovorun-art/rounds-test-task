import type { Competitor, CompetitorList } from '@competitor-pulse/contracts';

export interface AddCompetitorServiceRequest {
  id: string;
}
export type AddCompetitorServiceResponse = Competitor;

export type ListCompetitorServiceResponse = CompetitorList;

export interface RemoveCompetitorServiceRequest {
  id: string;
}
export type RemoveCompetitorServiceResponse = void;

/** Tracks competitors by id. */
export interface CompetitorService {
  /** @throws CompetitorAlreadyTrackedError when the id is tracked now. */
  add(req: AddCompetitorServiceRequest): Promise<AddCompetitorServiceResponse>;
  list(): Promise<ListCompetitorServiceResponse>;
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  remove(req: RemoveCompetitorServiceRequest): Promise<RemoveCompetitorServiceResponse>;
}

export const COMPETITOR_SERVICE = Symbol('CompetitorService');
