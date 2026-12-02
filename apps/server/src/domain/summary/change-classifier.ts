import type { ChangeKind, Listing } from '@competitor-pulse/contracts';

export interface ClassifyChangeClassifierRequest {
  /** The changed poll's listing; null when the poll was not listed. */
  listing: Listing | null;
  /** The listing the change is compared with: the poll before's, or the last one before a delisting; null when none. */
  before: Listing | null;
  /** The poll before was a delisting, so the listing is back. */
  returned: boolean;
}

export type ClassifyChangeClassifierResponse =
  /** Code writes it: one kind per changed field. */
  | { source: 'RULE'; kinds: ChangeKind[] }
  /** A new title, tagline or description: the LLM writes the whole change. */
  | { source: 'LLM' };

/** Tells who writes the summary of a changed poll, from its two listings alone. */
export interface ChangeClassifier {
  classify(req: ClassifyChangeClassifierRequest): ClassifyChangeClassifierResponse;
}

export const CHANGE_CLASSIFIER = Symbol('ChangeClassifier');
