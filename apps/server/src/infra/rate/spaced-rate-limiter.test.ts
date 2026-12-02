import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import { describe, expect, it } from 'vitest';
import { SpacedRateLimiter } from './spaced-rate-limiter.js';

const START = new Date('2026-12-01T10:00:00.000Z').getTime();

/** Time passes only when something sleeps. */
class FakeClock implements Clock {
  ms = START;
  now = () => new Date(this.ms);
}

class FakeSleeper implements Sleeper {
  constructor(private readonly clock: FakeClock) {}
  async sleep(req: { ms: number }) {
    this.clock.ms += req.ms;
  }
}

describe('SpacedRateLimiter', () => {
  const clock = new FakeClock();
  const aLimiter = (requestsPerSecond: number) => {
    clock.ms = START;
    return new SpacedRateLimiter({ clock, sleeper: new FakeSleeper(clock) }, { requestsPerSecond });
  };

  it('gives the first slot at once and the next one after the spacing', () => {
    const limiter = aLimiter(4);

    const slots = [limiter.tryAcquire(), limiter.tryAcquire()];
    clock.ms += 250;

    expect(slots).toEqual([true, false]);
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('acquire waits for the spacing', async () => {
    const limiter = aLimiter(4);
    await limiter.acquire();

    await limiter.acquire();

    expect(clock.ms - START).toBe(250);
  });

  it('gives no slot while paused and waits for the pause in acquire', async () => {
    const limiter = aLimiter(4);

    limiter.pause({ seconds: 30 });

    expect(limiter.tryAcquire()).toBe(false);
    await limiter.acquire();
    expect(clock.ms - START).toBe(30_000);
  });

  it('keeps the longer pause when a shorter one follows', async () => {
    const limiter = aLimiter(4);

    limiter.pause({ seconds: 10 });
    limiter.pause({ seconds: 2 });
    await limiter.acquire();

    expect(clock.ms - START).toBe(10_000);
  });
});
