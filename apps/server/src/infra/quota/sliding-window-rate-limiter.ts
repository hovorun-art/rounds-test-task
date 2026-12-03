import type { Clock } from '@competitor-pulse/kernel';
import type {
  AvailableRateLimiterResponse,
  PauseRateLimiterRequest,
  PauseRateLimiterResponse,
  SlotRateLimiter,
  TryAcquireRateLimiterResponse,
} from '../../domain/quota/rate-limiter.js';

export interface SlidingWindowRateLimiterDeps {
  clock: Clock;
}

export interface SlidingWindowRateLimiterParams {
  maxCalls: number;
  windowSeconds: number;
}

/** At most `maxCalls` starts in any window of `windowSeconds`, in a burst or spread out. */
export class SlidingWindowRateLimiter implements SlotRateLimiter {
  /** The start times (ms) still inside the window, oldest first. */
  private starts: number[] = [];
  private pausedUntil = 0;

  constructor(
    private readonly d: SlidingWindowRateLimiterDeps,
    private readonly p: SlidingWindowRateLimiterParams,
  ) {}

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
