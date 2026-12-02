/** Where a capacity run's server and source run, and who starts them. */
export interface CapacityStack {
  /** Makes the database ready to seed. */
  prepare(): Promise<void>;
  /** Starts the server and the source with their clocks at `clockStart`; resolves once both answer. */
  start(req: { clockStart: Date }): Promise<void>;
  /** Stops them, so the seeded competitors are not polled after the run. */
  stop(): Promise<void>;
}

/** The addresses the runner seeds and measures. */
export interface CapacityUrls {
  databaseUrl: string;
  apiUrl: string;
  sourceUrl: string;
}
