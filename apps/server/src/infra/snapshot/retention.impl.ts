import { DAY_MS } from '@competitor-pulse/kernel';
import type { Retention, StartBeforeRetentionRequest } from '../../domain/snapshot/retention.js';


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
