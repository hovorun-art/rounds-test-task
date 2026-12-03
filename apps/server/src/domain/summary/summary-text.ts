import type { ChangeKind, Listing } from '@competitor-pulse/contracts';

export interface WriteSummaryTextRequest {
  /** The kinds code wrote for the change, in their stored order. */
  kinds: ChangeKind[];
  /** The listing the change is compared with; null when none. */
  before: Listing | null;
  /** The listing the poll found; null for a delisting. */
  after: Listing | null;
}

export interface WriteSummaryTextResponse {
  text: string;
}

/** Writes the English summary of a change code covers, one sentence per kind. */
export interface SummaryText {
  write(req: WriteSummaryTextRequest): WriteSummaryTextResponse;
}

export const SUMMARY_TEXT = Symbol('SummaryText');
