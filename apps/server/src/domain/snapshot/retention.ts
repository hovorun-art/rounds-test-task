export interface StartBeforeRetentionRequest {
  time: Date;
}

/** How far back polls are kept: the one place the cutoff is computed. */
export interface Retention {
  /** The oldest time still kept, seen from `time`. */
  startBefore(req: StartBeforeRetentionRequest): Date;
}
