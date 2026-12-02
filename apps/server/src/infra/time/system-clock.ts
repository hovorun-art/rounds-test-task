import type { Clock, NowClockResponse } from '@competitor-pulse/kernel';

export interface SystemClockParams {
  /** Left out, the clock starts at the real time. */
  start?: Date;
  /** How many times faster than real time the clock runs; left out, 1. */
  speed?: number;
}

export class SystemClock implements Clock {
  private readonly startedAtReal = Date.now();
  private readonly startedAt: number;
  private readonly speed: number;

  constructor(p: SystemClockParams = {}) {
    this.startedAt = (p.start ?? new Date(this.startedAtReal)).getTime();
    this.speed = p.speed ?? 1;
  }

  now(): NowClockResponse {
    return new Date(this.startedAt + (Date.now() - this.startedAtReal) * this.speed);
  }
}
