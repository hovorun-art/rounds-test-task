const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionParams {
  /** The days of polls kept. */
  days: number;
}

export interface StartBeforeRetentionRequest {
  time: Date;
}

/** How far back polls are kept: the one place the cutoff is computed. */
export class Retention {
  constructor(private readonly p: RetentionParams) {}

  /** The oldest time still kept, seen from `time`. */
  startBefore(req: StartBeforeRetentionRequest): Date {
    return new Date(req.time.getTime() - this.p.days * DAY_MS);
  }
}
