/** Polls every tracked competitor on an interval within the source's rate limit. */
export interface PollingLoop {
  /** Starts ticking on the poll interval; the first tick runs at once. */
  start(): void;
  /** Stops ticking and resolves when the polls in progress are done. */
  stop(): Promise<void>;
  /** One pass: finishes the stuck polls, then polls the due competitors; resolves when they are done. */
  tick(): Promise<void>;
}

export const POLLING_LOOP = Symbol('PollingLoop');
