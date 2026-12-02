import type { SummaryStatus } from '@competitor-pulse/contracts';

export type SummaryOutcome =
  | { kind: 'USABLE' }
  | { kind: 'UNUSABLE' }
  /** The call failed or timed out, or the work on the row threw. */
  | { kind: 'FAILED' }
  | { kind: 'RATE_LIMITED'; retryAfterSeconds: number | null }
  /** The reservation found the day's cap reached. */
  | { kind: 'CAP_REACHED' };

export interface DecideSummaryRetryPolicyRequest {
  outcome: SummaryOutcome;
  /** The row's attempts after the take that led here. */
  attempts: number;
  /** When the poll was finished. */
  polledAt: Date;
  now: Date;
}

export interface DecideSummaryRetryPolicyResponse {
  status: SummaryStatus;
  attempts: number;
  /** When a row that stays `PENDING` may be taken again; null when the status is final. */
  nextAttemptAt: Date | null;
}

export interface AtCapSummaryRetryPolicyRequest {
  now: Date;
}

export interface AtCapSummaryRetryPolicyResponse {
  /** A waiting change whose poll finished before this ends at the cap. */
  olderThan: Date;
  /** The other waiting changes may be taken again at this time. */
  waitUntil: Date;
}

/** The only place that decides what happens to a row after an attempt: its next status, attempts and time. */
export interface SummaryRetryPolicy {
  decide(req: DecideSummaryRetryPolicyRequest): DecideSummaryRetryPolicyResponse;
  /** What the queue does when the cap is reached: the same rule `decide` applies to one row, for all the waiting ones. */
  atCap(req: AtCapSummaryRetryPolicyRequest): AtCapSummaryRetryPolicyResponse;
}

export const SUMMARY_RETRY_POLICY = Symbol('SummaryRetryPolicy');
