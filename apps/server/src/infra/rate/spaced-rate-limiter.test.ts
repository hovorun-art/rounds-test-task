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

  it('gives the first slot at once and the next one after the spacing', () => {
    const first = limiter.tryAcquire();
    const second = limiter.tryAcquire();
    vi.advanceTimersByTime(250);
    const third = limiter.tryAcquire();

    expect([first, second, third]).toEqual([true, false, true]);
  });

  it('acquire waits for the spacing', async () => {
    await limiter.acquire();
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 250 });
  });

  it('gives no slot while paused', () => {
    limiter.pause({ seconds: 30 });

    const slot = limiter.tryAcquire();

    expect(slot).toBe(false);
  });

  it('acquire waits for the pause', async () => {
    limiter.pause({ seconds: 30 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 30_000 });
  });

  it('gives a slot again once the pause ends', () => {
    limiter.pause({ seconds: 30 });

    vi.advanceTimersByTime(30_000);

    expect(limiter.tryAcquire()).toBe(true);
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

  it('has one slot free until it is taken', () => {
    const before = limiter.available();
    limiter.tryAcquire();

    expect([before, limiter.available()]).toEqual([1, 0]);
  });
});
