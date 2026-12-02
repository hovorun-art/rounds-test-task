import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimerSleeper } from './timer-sleeper.js';

describe('TimerSleeper', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sleeps the given time', async () => {
    const done = vi.fn();
    void new TimerSleeper().sleep({ ms: 1000 }).then(done);

    await vi.advanceTimersByTimeAsync(999);
    expect(done).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('sleeps less real time when the clock runs faster', async () => {
    const done = vi.fn();
    void new TimerSleeper({ speed: 10 }).sleep({ ms: 1000 }).then(done);

    await vi.advanceTimersByTimeAsync(99);
    expect(done).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
