import type { Clock, NowClockResponse } from '@competitor-pulse/kernel';

export class SystemClock implements Clock {
  now(): NowClockResponse {
    return new Date();
  }
}
