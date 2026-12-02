export interface ReserveLlmDailyBudgetRequest {
  now: Date;
}
export interface ReserveLlmDailyBudgetResponse {
  /** False when the day's cap is reached. */
  reserved: boolean;
  /** The UTC day of `now`, the one to give a call back to. */
  day: Date;
}

export interface ReleaseLlmDailyBudgetRequest {
  /** The day the call was reserved on. */
  day: Date;
}
export type ReleaseLlmDailyBudgetResponse = void;

/** The LLM calls of a UTC day that count against the cap, shared by every server process. */
export interface LlmDailyBudget {
  reserve(req: ReserveLlmDailyBudgetRequest): Promise<ReserveLlmDailyBudgetResponse>;
  /** Gives a reserved call back; the count never goes below 0. */
  release(req: ReleaseLlmDailyBudgetRequest): Promise<ReleaseLlmDailyBudgetResponse>;
}

export const LLM_DAILY_BUDGET = Symbol('LlmDailyBudget');
