/** Writes the summaries of changed polls apart from polling, under the rate, the cap and the retry policy. */
export interface SummarizerLoop {
  /** Starts ticking; the first tick runs at once. */
  start(): void;
  /** Stops ticking and resolves when the work in progress is done. */
  stop(): Promise<void>;
  /** One pass: takes the due rows for the free slots and works on them; resolves when they are done. */
  tick(): Promise<void>;
}

export const SUMMARIZER_LOOP = Symbol('SummarizerLoop');
