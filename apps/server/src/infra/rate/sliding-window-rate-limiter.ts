import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type {
  AcquireRateLimiterResponse,
  AvailableRateLimiterResponse,
  PauseRateLimiterRequest,
  PauseRateLimiterResponse,
  RateLimiter,
  TryAcquireRateLimiterResponse,
} from './rate-limiter.js';

export interface SlidingWindowRateLimiterDeps {
  clock: Clock;
  sleeper: Sleeper;
}

export interface SlidingWindowRateLimiterParams {
  maxCalls: number;
  windowSeconds: number;
}

/** At most `maxCalls` starts in any window of `windowSeconds`, in a burst or spread out. */
export class SlidingWindowRateLimiter implements RateLimiter {
  /** The start times (ms) still inside the window, oldest first. */
  private starts: number[] = [];
  private pausedUntil = 0;

  constructor(
    private readonly d: SlidingWindowRateLimiterDeps,
    private readonly p: SlidingWindowRateLimiterParams,
  ) {}

  async acquire(): Promise<AcquireRateLimiterResponse> {
    while (!this.tryAcquire()) {
      const freeAt = this.starts.length < this.p.maxCalls ? 0 : this.starts[0]! + this.windowMs();
      await this.d.sleeper.sleep({ ms: Math.max(freeAt, this.pausedUntil) - this.d.clock.now().getTime() });
    }
  }

  available(): AvailableRateLimiterResponse {
    const now = this.d.clock.now().getTime();
    this.starts = this.starts.filter((start) => start + this.windowMs() > now);
    return this.pausedUntil > now ? 0 : this.p.maxCalls - this.starts.length;
  }

  tryAcquire(): TryAcquireRateLimiterResponse {
    if (this.available() === 0) {
      return false;
    }
    this.starts.push(this.d.clock.now().getTime());
    return true;
  }

  pause(req: PauseRateLimiterRequest): PauseRateLimiterResponse {
    this.pausedUntil = Math.max(this.pausedUntil, this.d.clock.now().getTime() + req.seconds * 1000);
  }

  private windowMs(): number {
    return this.p.windowSeconds * 1000;
  }
}
