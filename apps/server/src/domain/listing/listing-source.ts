import type { FailureReason } from '@competitor-pulse/contracts';

export interface FetchListingSourceRequest {
  competitorId: string;
}

export type FetchListingSourceResponse =
  | { kind: 'LISTED'; raw: Record<string, unknown> }
  | { kind: 'NOT_LISTED' }
  | { kind: 'RATE_LIMITED'; retryAfterSeconds: number }
  | { kind: 'FAILED'; failure: Exclude<FailureReason, 'RATE_LIMITED' | 'INTERRUPTED'> };

/** The external source of competitor listings. */
export interface ListingSource {
  /** Never throws: every way a request can end is an answer. */
  fetch(req: FetchListingSourceRequest): Promise<FetchListingSourceResponse>;
}

export const LISTING_SOURCE = Symbol('ListingSource');
