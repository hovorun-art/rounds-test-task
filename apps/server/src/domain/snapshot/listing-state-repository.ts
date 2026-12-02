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

export interface UpdateListingStateRepositoryRequest {
  /** One state, by its id or by its competitor and hash. */
  where: { id: number } | { competitorId: string; hash: string };
  /** When a poll found the listing or compared with it; the cleanup keeps a state used within the retention. */
  data: { usedAt: Date };
}
/** The state marked, in the same statement; null when there is none (never created, or deleted meanwhile). */
export type UpdateListingStateRepositoryResponse = ListingStateRecord | null;

/** The listing_states table, plain CRUD; a state's listing never changes, only the time it was last used. */
export interface ListingStateRepository {
  create(req: CreateListingStateRepositoryRequest): Promise<CreateListingStateRepositoryResponse>;
  find(req: FindListingStateRepositoryRequest): Promise<FindListingStateRepositoryResponse>;
  update(req: UpdateListingStateRepositoryRequest): Promise<UpdateListingStateRepositoryResponse>;
}

export const LISTING_STATE_REPOSITORY = Symbol('ListingStateRepository');
