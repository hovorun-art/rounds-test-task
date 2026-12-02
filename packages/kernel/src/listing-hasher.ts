export interface HashListingHasherRequest {
  title: string | null;
  tagline: string | null;
  description: string | null;
  price: {
    text?: string | null;
    amount: number | null;
    currency: string | null;
    period: string | null;
  };
}

export type HashListingHasherResponse = string;

/** The fingerprint of a listing: two listings with the same compared content have the same one. */
export interface ListingHasher {
  hash(req: HashListingHasherRequest): HashListingHasherResponse;
}
