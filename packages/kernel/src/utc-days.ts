/** One UTC day: the unit of the snapshot partitions, the retention and the midnight jobs. */
export const DAY_MS = 24 * 60 * 60 * 1000;

export interface NextMidnightUtcDaysRequest {
  time: Date;
}

export type NextMidnightUtcDaysResponse = Date;

export interface BeforeUtcDaysRequest {
  time: Date;
  days: number;
}

export type BeforeUtcDaysResponse = Date;

export interface UtcDays {
  /** The first UTC midnight after `time` (a day later when `time` is a midnight itself). */
  nextMidnight(req: NextMidnightUtcDaysRequest): NextMidnightUtcDaysResponse;
  /** The time that many days before `time`. */
  before(req: BeforeUtcDaysRequest): BeforeUtcDaysResponse;
}

export class UtcDaysImpl implements UtcDays {
  nextMidnight(req: NextMidnightUtcDaysRequest): NextMidnightUtcDaysResponse {
    return new Date((Math.floor(req.time.getTime() / DAY_MS) + 1) * DAY_MS);
  }

  before(req: BeforeUtcDaysRequest): BeforeUtcDaysResponse {
    return new Date(req.time.getTime() - req.days * DAY_MS);
  }
}
