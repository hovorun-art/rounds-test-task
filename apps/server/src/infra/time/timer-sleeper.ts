import type { Sleeper, SleepSleeperRequest, SleepSleeperResponse } from '@competitor-pulse/kernel';

export interface TimerSleeperParams {
  /** The speed of the clock it goes with: a sleep of `ms` on that clock takes `ms / speed` of real time; left out, 1. */
  speed?: number;
}

export class TimerSleeper implements Sleeper {
  constructor(private readonly p: TimerSleeperParams = {}) {}

  sleep(req: SleepSleeperRequest): Promise<SleepSleeperResponse> {
    return new Promise((resolve) => setTimeout(resolve, req.ms / (this.p.speed ?? 1)));
  }
}
