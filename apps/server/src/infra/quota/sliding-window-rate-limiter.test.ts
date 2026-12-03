import type { Clock } from '@competitor-pulse/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlidingWindowRateLimiter } from './sliding-window-rate-limiter.js';

describe('SlidingWindowRateLimiter', () => {
  const clock: Clock = { now: () => new Date() };
  let limiter: SlidingWindowRateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    limiter = new SlidingWindowRateLimiter({ clock }, { maxCalls: 3, windowSeconds: 60 });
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
});
