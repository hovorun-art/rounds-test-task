import type { Sleeper, SleepSleeperRequest, SleepSleeperResponse } from '@competitor-pulse/kernel';

export class TimerSleeper implements Sleeper {
  sleep(req: SleepSleeperRequest): Promise<SleepSleeperResponse> {
    return new Promise((resolve) => setTimeout(resolve, req.ms));
  }
}
