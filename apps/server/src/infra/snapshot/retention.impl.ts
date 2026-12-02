import type { Retention, StartBeforeRetentionRequest } from '../../domain/snapshot/retention.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionImplParams {
  /** The days of polls kept. */
  days: number;
}

export class RetentionImpl implements Retention {
  constructor(private readonly p: RetentionImplParams) {}

  startBefore(req: StartBeforeRetentionRequest): Date {
    return new Date(req.time.getTime() - this.p.days * DAY_MS);
  }
}
