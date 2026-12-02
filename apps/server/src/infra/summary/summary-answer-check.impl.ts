import type {
  CheckSummaryAnswerCheckRequest,
  CheckSummaryAnswerCheckResponse,
  SummaryAnswerCheck,
} from '../../domain/summary/summary-answer-check.js';

export interface SummaryAnswerCheckImplParams {
  maxLength: number;
}

export class SummaryAnswerCheckImpl implements SummaryAnswerCheck {
  constructor(private readonly p: SummaryAnswerCheckImplParams) {}

  check(req: CheckSummaryAnswerCheckRequest): CheckSummaryAnswerCheckResponse {
    const text = req.text.trim();
    if (text === '' || text.length > this.p.maxLength || req.cutOff) {
      return { kind: 'UNUSABLE' };
    }
    return { kind: 'USABLE', text };
  }
}
