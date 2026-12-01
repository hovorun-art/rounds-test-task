export interface CompetitorRecord {
  id: string;
  createdAt: Date;
}

export interface CreateCompetitorRepositoryRequest {
  id: string;
}
/** Null when a row with this id already exists, deleted or not. */
export type CreateCompetitorRepositoryResponse = CompetitorRecord | null;

export interface FindCompetitorRepositoryRequest {
  id: string;
}
/** Null when no row that is not deleted has this id. */
export type FindCompetitorRepositoryResponse = CompetitorRecord | null;

export type ListCompetitorRepositoryResponse = CompetitorRecord[];

export interface UpdateCompetitorRepositoryRequest {
  id: string;
  /** Filter: true reaches only a deleted row; left out, only a row that is not deleted. */
  deleted?: true;
  data: { deletedAt: Date | null };
}
/** Null when no row matched the id and the filter. */
export type UpdateCompetitorRepositoryResponse = CompetitorRecord | null;

export interface RemoveCompetitorRepositoryRequest {
  id: string;
}
/** False when no row that is not deleted has this id. */
export type RemoveCompetitorRepositoryResponse = boolean;

/** The competitors table, plain CRUD; removing is a soft delete. */
export interface CompetitorRepository {
  create(req: CreateCompetitorRepositoryRequest): Promise<CreateCompetitorRepositoryResponse>;
  update(req: UpdateCompetitorRepositoryRequest): Promise<UpdateCompetitorRepositoryResponse>;
  remove(req: RemoveCompetitorRepositoryRequest): Promise<RemoveCompetitorRepositoryResponse>;
  find(req: FindCompetitorRepositoryRequest): Promise<FindCompetitorRepositoryResponse>;
  list(): Promise<ListCompetitorRepositoryResponse>;
}

export const COMPETITOR_REPOSITORY = Symbol('CompetitorRepository');
