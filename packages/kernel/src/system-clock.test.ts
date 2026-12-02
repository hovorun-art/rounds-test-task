import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemClock } from './system-clock.js';

describe('SystemClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('follows the real time by default', () => {
    const clock = new SystemClock();

    vi.advanceTimersByTime(5000);

    expect(clock.now()).toEqual(new Date('2026-12-01T10:00:05.000Z'));
  });

  it('starts at the configured time', () => {
    const clock = new SystemClock({ start: new Date('2026-12-31T23:55:00.000Z') });

    vi.advanceTimersByTime(5000);

    expect(clock.now()).toEqual(new Date('2026-12-31T23:55:05.000Z'));
  });

  it('runs faster by the configured speed', () => {
    const clock = new SystemClock({ start: new Date('2026-12-31T23:55:00.000Z'), speed: 60 });

    vi.advanceTimersByTime(5000);

    expect(clock.now()).toEqual(new Date('2027-01-01T00:00:00.000Z'));
  });

  it('runs faster from the real time by default', () => {
    const clock = new SystemClock({ speed: 60 });

    vi.advanceTimersByTime(5000);

    expect(clock.now()).toEqual(new Date('2026-12-01T10:05:00.000Z'));
  });
});
