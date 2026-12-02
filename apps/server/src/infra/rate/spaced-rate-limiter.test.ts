import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { SpacedRateLimiter } from './spaced-rate-limiter.js';

describe('SpacedRateLimiter', () => {
  const sleeper = mockDeep<Sleeper>();
  const clock: Clock = { now: () => new Date() };
  let limiter: SpacedRateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    mockReset(sleeper);
    limiter = new SpacedRateLimiter({ clock, sleeper }, { requestsPerSecond: 4 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The next sleep lets the time pass. */
  const sleepOnce = () => {
    sleeper.sleep.mockImplementationOnce(async (req) => {
      vi.advanceTimersByTime(req.ms);
    });
  };

  it('acquire waits for the spacing', async () => {
    await limiter.acquire();
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 250 });
  });

  it('spaces the requests by the rate divided between instances', async () => {
    const limiterOfOneOfFive = new SpacedRateLimiter({ clock, sleeper }, { requestsPerSecond: 5 / 2 });
    await limiterOfOneOfFive.acquire();
    sleepOnce();

    await limiterOfOneOfFive.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 400 });
  });

  it('acquire waits for the pause', async () => {
    limiter.pause({ seconds: 30 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 30_000 });
  });

  it('keeps the longer pause when a shorter one follows', async () => {
    limiter.pause({ seconds: 10 });
    limiter.pause({ seconds: 2 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 10_000 });
  });

  it('waits for the spacing when the pause ends sooner', async () => {
    await limiter.acquire();
    limiter.pause({ seconds: 0.1 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 250 });
  });
});
