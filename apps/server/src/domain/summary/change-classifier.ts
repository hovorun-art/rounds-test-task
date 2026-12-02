import type { ChangeKind, Listing, PreviousPoll } from '@competitor-pulse/contracts';

export interface ClassifyChangeClassifierRequest {
  /** The changed poll's listing; null when the poll was not listed. */
  listing: Listing | null;
  /** The poll before it; null when there was none. */
  previous: PreviousPoll | null;
  /** The last listing before this poll, delistings skipped; null when the competitor was never listed. */
  lastListed: Listing | null;
  /** Every earlier listing state of the competitor. */
  earlier: Listing[];
}

export type ClassifyChangeClassifierResponse =
  /** Code writes it: one kind per changed field. */
  | { source: 'RULE'; kinds: ChangeKind[] }
  /** A new tagline or description: the LLM writes it. */
  | { source: 'LLM' };

/** Tells who writes the summary of a changed poll. */
export interface ChangeClassifier {
  classify(req: ClassifyChangeClassifierRequest): ClassifyChangeClassifierResponse;
}

export const CHANGE_CLASSIFIER = Symbol('ChangeClassifier');
