import type { Listing, ListingField } from '@competitor-pulse/contracts';

export interface NormalizeListingNormalizerRequest {
  raw: Record<string, unknown>;
  /** The listing the fields are kept from; null when there is none. */
  before: Listing | null;
  /** The fields the answer lacks that are filled from `before`; a lacking field not named stays empty. */
  keep: ListingField[];
}

/** The compared fields of a listing in their normal form, and the hash over them. */
export interface NormalizeListingNormalizerResponse {
  listing: Listing;
  hash: string;
  /** The fields the answer lacked (missing, empty or null), whether kept or not. */
  missing: ListingField[];
}

/** Turns a raw listing answer into the fields that matter, so equal listings get equal hashes. */
export interface ListingNormalizer {
  normalize(req: NormalizeListingNormalizerRequest): NormalizeListingNormalizerResponse;
}

export const LISTING_NORMALIZER = Symbol('ListingNormalizer');
