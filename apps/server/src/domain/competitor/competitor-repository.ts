export interface CompetitorRecord {
  id: string;
  addedAt: Date;
}

export interface CreateCompetitorRepositoryRequest {
  id: string;
  addedAt: Date;
}
/** Null when a row with this id already exists, tracked or removed. */
export type CreateCompetitorRepositoryResponse = CompetitorRecord | null;

export type ListTrackedCompetitorRepositoryResponse = CompetitorRecord[];

export interface TrackAgainCompetitorRepositoryRequest {
  id: string;
  addedAt: Date;
}
/** Null when the row is not removed (tracked now). */
export type TrackAgainCompetitorRepositoryResponse = CompetitorRecord | null;

export interface RemoveCompetitorRepositoryRequest {
  id: string;
  removedAt: Date;
}
/** False when no tracked row has this id. */
export type RemoveCompetitorRepositoryResponse = boolean;

/** The competitors table. Track-again and remove change a row only in the expected state. */
export interface CompetitorRepository {
  create(req: CreateCompetitorRepositoryRequest): Promise<CreateCompetitorRepositoryResponse>;
  listTracked(): Promise<ListTrackedCompetitorRepositoryResponse>;
  trackAgain(req: TrackAgainCompetitorRepositoryRequest): Promise<TrackAgainCompetitorRepositoryResponse>;
  remove(req: RemoveCompetitorRepositoryRequest): Promise<RemoveCompetitorRepositoryResponse>;
}

export const COMPETITOR_REPOSITORY = Symbol('CompetitorRepository');
