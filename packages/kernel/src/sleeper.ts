export interface SleepSleeperRequest {
  ms: number;
}

export type SleepSleeperResponse = void;

export interface Sleeper {
  sleep(req: SleepSleeperRequest): Promise<SleepSleeperResponse>;
}

export const SLEEPER = Symbol('Sleeper');
