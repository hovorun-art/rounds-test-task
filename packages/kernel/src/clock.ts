export type NowClockResponse = Date;

export interface Clock {
  now(): NowClockResponse;
}

export const CLOCK = Symbol('Clock');
