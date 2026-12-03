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

  it('does not wait for the first request', async () => {
    await limiter.acquire();

    expect(sleeper.sleep).not.toHaveBeenCalled();
  });

  it.each([
    { requestsPerSecond: 4, spacingMs: 250 },
    { requestsPerSecond: 2.5, spacingMs: 400 },
  ])('acquire waits $spacingMs ms for the spacing at $requestsPerSecond requests per second', async (row) => {
    const spaced = new SpacedRateLimiter({ clock, sleeper }, { requestsPerSecond: row.requestsPerSecond });
    await spaced.acquire();
    sleepOnce();

    await spaced.acquire();

    expect(sleeper.sleep).toHaveBeenCalledTimes(1);
    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: row.spacingMs });
  });

  it('does not wait when the spacing has already passed', async () => {
    await limiter.acquire();
    vi.advanceTimersByTime(250);

    await limiter.acquire();

    expect(sleeper.sleep).not.toHaveBeenCalled();
  });

  it('gives two concurrent requests separate slots', async () => {
    sleepOnce();

    await Promise.all([limiter.acquire(), limiter.acquire()]);

    expect(sleeper.sleep).toHaveBeenCalledTimes(1);
    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 250 });
  });

  it('acquire waits for the pause', async () => {
    limiter.pause({ seconds: 30 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledTimes(1);
    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 30_000 });
  });

  it('keeps the longer pause when a shorter one follows', async () => {
    limiter.pause({ seconds: 10 });
    limiter.pause({ seconds: 2 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledTimes(1);
    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 10_000 });
  });

  it('waits for the spacing when the pause ends sooner', async () => {
    await limiter.acquire();
    limiter.pause({ seconds: 0.1 });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledTimes(1);
    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 250 });
  });

  it('waits longer when a pause comes while it waits for the spacing', async () => {
    await limiter.acquire();
    sleeper.sleep.mockImplementationOnce(async (req) => {
      limiter.pause({ seconds: 1 });
      vi.advanceTimersByTime(req.ms);
    });
    sleepOnce();

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledTimes(2);
    expect(sleeper.sleep).toHaveBeenNthCalledWith(1, { ms: 250 });
    expect(sleeper.sleep).toHaveBeenNthCalledWith(2, { ms: 750 });
  });
});
