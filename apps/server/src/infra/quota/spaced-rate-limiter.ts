import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type {
  AcquireRateLimiterResponse,
  PauseRateLimiterRequest,
  PauseRateLimiterResponse,
  WaitingRateLimiter,
} from '../../domain/quota/rate-limiter.js';

export interface SpacedRateLimiterDeps {
  clock: Clock;
  sleeper: Sleeper;
}

export interface SpacedRateLimiterParams {
  requestsPerSecond: number;
}

/** One request every `1 / requestsPerSecond` seconds, whatever asks for it; every loop makes its own. */
export class SpacedRateLimiter implements WaitingRateLimiter {
  /** The earliest time of the next request. */
  private nextRequestAt = 0;
  private pausedUntil = 0;

  constructor(
    private readonly d: SpacedRateLimiterDeps,
    private readonly p: SpacedRateLimiterParams,
  ) {}

  async acquire(): Promise<AcquireRateLimiterResponse> {
    while (!this.tryAcquire()) {
      const now = this.d.clock.now().getTime();
      await this.d.sleeper.sleep({ ms: Math.max(this.nextRequestAt, this.pausedUntil) - now });
    }
  }

  pause(req: PauseRateLimiterRequest): PauseRateLimiterResponse {
    this.pausedUntil = Math.max(this.pausedUntil, this.d.clock.now().getTime() + req.seconds * 1000);
  }

  private available(): number {
    return Math.max(this.nextRequestAt, this.pausedUntil) > this.d.clock.now().getTime() ? 0 : 1;
  }

  private tryAcquire(): boolean {
    if (this.available() === 0) {
      return false;
    }
    const now = this.d.clock.now().getTime();
    this.nextRequestAt = now + 1000 / this.p.requestsPerSecond;
    return true;
  }
}
