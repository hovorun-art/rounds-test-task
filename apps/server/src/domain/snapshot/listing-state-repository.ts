import type { Listing } from '@competitor-pulse/contracts';

export interface ListingStateRecord {
  id: number;
  competitorId: string;
  hash: string;
  listing: Listing;
}

export interface CreateListingStateRepositoryRequest {
  competitorId: string;
  hash: string;
  listing: Listing;
  raw: Record<string, unknown>;
}
/** Null when the competitor already has a state with this hash. */
export type CreateListingStateRepositoryResponse = ListingStateRecord | null;

export interface FindListingStateRepositoryRequest {
  where: {
    id?: { in: number[] };
    competitorId?: string;
    hash?: string;
  };
}
/** The states that are not deleted and match. */
export type FindListingStateRepositoryResponse = ListingStateRecord[];

/** The listing_states table, plain CRUD; a state is never updated or deleted. */
export interface ListingStateRepository {
  create(req: CreateListingStateRepositoryRequest): Promise<CreateListingStateRepositoryResponse>;
  find(req: FindListingStateRepositoryRequest): Promise<FindListingStateRepositoryResponse>;
}

export const LISTING_STATE_REPOSITORY = Symbol('ListingStateRepository');
