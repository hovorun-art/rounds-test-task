/** Polls every tracked competitor of this instance at its interval, within the source's rate limit. */
export interface PollingLoop {
  /** Starts dispatching; the schedule is loaded at once and refreshed every configured period. */
  start(): void;
  /** Stops dispatching and resolves when the polls in flight are done. */
  stop(): Promise<void>;
  /** One pass: refreshes the schedule, then polls every competitor due now; resolves when those polls are done. */
  tick(): Promise<void>;
}

export const POLLING_LOOP = Symbol('PollingLoop');
