import type { Listing } from '@competitor-pulse/contracts';

export interface NormalizeListingNormalizerRequest {
  raw: Record<string, unknown>;
}

/** The compared fields of a listing in their normal form, and the hash over them. */
export interface NormalizeListingNormalizerResponse {
  listing: Listing;
  hash: string;
}

/** Turns a raw listing answer into the fields that matter, so equal listings get equal hashes. */
export interface ListingNormalizer {
  normalize(req: NormalizeListingNormalizerRequest): NormalizeListingNormalizerResponse;
}

export const LISTING_NORMALIZER = Symbol('ListingNormalizer');
