export interface CheckSummaryAnswerCheckRequest {
  text: string;
  /** The model stopped at its length limit. */
  cutOff: boolean;
}

export type CheckSummaryAnswerCheckResponse =
  /** The answer trimmed. */
  | { kind: 'USABLE'; text: string }
  /** Empty, over the maximum length or cut off. */
  | { kind: 'UNUSABLE' };

/** Decides whether an LLM answer can be shown as the summary. */
export interface SummaryAnswerCheck {
  check(req: CheckSummaryAnswerCheckRequest): CheckSummaryAnswerCheckResponse;
}

export const SUMMARY_ANSWER_CHECK = Symbol('SummaryAnswerCheck');
