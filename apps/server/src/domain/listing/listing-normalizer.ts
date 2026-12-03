import type { Listing } from '@competitor-pulse/contracts';

export interface NormalizeListingNormalizerRequest {
  raw: Record<string, unknown>;
}

/** The compared fields of a listing in their normal form, the hash over them, and the promo banner apart from both. */
export interface NormalizeListingNormalizerResponse {
  listing: Listing;
  hash: string;
  /** Null when the answer shows none. */
  banner: string | null;
}

/** Turns a raw listing answer into the fields that matter, so equal listings get equal hashes. */
export interface ListingNormalizer {
  normalize(req: NormalizeListingNormalizerRequest): NormalizeListingNormalizerResponse;
}

export const LISTING_NORMALIZER = Symbol('ListingNormalizer');
