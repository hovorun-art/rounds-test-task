import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import { SlidingWindowRateLimiter } from './sliding-window-rate-limiter.js';

describe('SlidingWindowRateLimiter', () => {
  const sleeper = mockDeep<Sleeper>();
  const clock: Clock = { now: () => new Date() };
  let limiter: SlidingWindowRateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    mockReset(sleeper);
    limiter = new SlidingWindowRateLimiter({ clock, sleeper }, { maxCalls: 3, windowSeconds: 60 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives all the free slots at once and none after them', () => {
    const slots = [limiter.tryAcquire(), limiter.tryAcquire(), limiter.tryAcquire(), limiter.tryAcquire()];

    expect(slots).toEqual([true, true, true, false]);
  });

  it('counts the slots left in the window', () => {
    limiter.tryAcquire();

    expect(limiter.available()).toBe(2);
  });

  it('gives a slot back when its start leaves the window', () => {
    limiter.tryAcquire();
    vi.advanceTimersByTime(30_000);
    limiter.tryAcquire();
    limiter.tryAcquire();

    vi.advanceTimersByTime(30_000);

    expect(limiter.available()).toBe(1);
  });

  it('gives no slot while paused', () => {
    limiter.pause({ seconds: 30 });

    expect(limiter.available()).toBe(0);
  });

  it('keeps the longer pause when a shorter one follows', () => {
    limiter.pause({ seconds: 30 });
    limiter.pause({ seconds: 5 });
    vi.advanceTimersByTime(10_000);

    expect(limiter.tryAcquire()).toBe(false);
  });

  it('acquire waits until the oldest start leaves the window', async () => {
    limiter.tryAcquire();
    vi.advanceTimersByTime(10_000);
    limiter.tryAcquire();
    limiter.tryAcquire();
    sleeper.sleep.mockImplementationOnce(async (req) => {
      vi.advanceTimersByTime(req.ms);
    });

    await limiter.acquire();

    expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 50_000 });
  });
});
