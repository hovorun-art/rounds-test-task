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
  where: { id?: string };
}
/** The rows that are not deleted and match, ordered by id. */
export type FindCompetitorRepositoryResponse = CompetitorRecord[];

export interface UpdateCompetitorRepositoryRequest {
  where: {
    id: string;
    /** True reaches only a deleted row; left out, only a row that is not deleted. */
    deleted?: true;
  };
  data: { deletedAt: Date | null };
}
/** Null when no row matched the filter. */
export type UpdateCompetitorRepositoryResponse = CompetitorRecord | null;

export interface DeleteCompetitorRepositoryRequest {
  where: { id: string };
}
/** False when no row that is not deleted has this id. */
export type DeleteCompetitorRepositoryResponse = boolean;

/** The competitors table, plain CRUD; deleting is a soft delete. */
export interface CompetitorRepository {
  create(req: CreateCompetitorRepositoryRequest): Promise<CreateCompetitorRepositoryResponse>;
  find(req: FindCompetitorRepositoryRequest): Promise<FindCompetitorRepositoryResponse>;
  update(req: UpdateCompetitorRepositoryRequest): Promise<UpdateCompetitorRepositoryResponse>;
  delete(req: DeleteCompetitorRepositoryRequest): Promise<DeleteCompetitorRepositoryResponse>;
}

export const COMPETITOR_REPOSITORY = Symbol('CompetitorRepository');
