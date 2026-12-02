import { createHash } from 'node:crypto';
import type { HashListingHasherRequest, HashListingHasherResponse, ListingHasher } from './listing-hasher.js';

export class Sha256ListingHasher implements ListingHasher {
  /** The parsed price is compared; the text only when the price could not be read. */
  hash(req: HashListingHasherRequest): HashListingHasherResponse {
    const { text, amount, currency, period } = req.price;
    const price = amount === null ? { text } : { amount, currency, period };
    const compared = [req.title, req.tagline, req.description, price];
    return createHash('sha256').update(JSON.stringify(compared)).digest('hex');
  }
}
