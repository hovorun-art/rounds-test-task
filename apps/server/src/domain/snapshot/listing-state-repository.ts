import type { Listing } from '@competitor-pulse/contracts';

export interface ListingStateRecord {
  id: number;
  competitorId: string;
  hash: string;
  listing: Listing;
}

export interface FindListingStateRepositoryRequest {
  competitorId: string;
  hash: string;
}
export type FindListingStateRepositoryResponse = ListingStateRecord | null;

export interface AddListingStateRepositoryRequest {
  competitorId: string;
  hash: string;
  listing: Listing;
  raw: Record<string, unknown>;
}
/** The new row, or the existing one when the competitor already has a state with this hash. */
export type AddListingStateRepositoryResponse = ListingStateRecord;

export interface FindByIdsListingStateRepositoryRequest {
  ids: number[];
}
export type FindByIdsListingStateRepositoryResponse = ListingStateRecord[];

/** The listing_states table, plain CRUD; a state is never updated. */
export interface ListingStateRepository {
  find(req: FindListingStateRepositoryRequest): Promise<FindListingStateRepositoryResponse>;
  add(req: AddListingStateRepositoryRequest): Promise<AddListingStateRepositoryResponse>;
  findByIds(req: FindByIdsListingStateRepositoryRequest): Promise<FindByIdsListingStateRepositoryResponse>;
}

export const LISTING_STATE_REPOSITORY = Symbol('ListingStateRepository');
