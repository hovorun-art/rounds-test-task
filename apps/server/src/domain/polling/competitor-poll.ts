export interface PollCompetitorPollRequest {
  competitorId: string;
  /** Called on a 429 with the wait; resolves when the global pause is over, then the poll asks again. */
  onRateLimited(req: { retryAfterSeconds: number }): Promise<void>;
}
export type PollCompetitorPollResponse = void;

/** One poll of one competitor: from the poll in progress to the stored answer. */
export interface CompetitorPoll {
  /** Never throws; when the save fails the poll stays POLLING for the sweep. */
  poll(req: PollCompetitorPollRequest): Promise<PollCompetitorPollResponse>;
}

export const COMPETITOR_POLL = Symbol('CompetitorPoll');
