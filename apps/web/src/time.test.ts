import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDate, formatDateTime, formatDayTime, formatMonthDay, formatTime, isWithinDay, timeAgo } from './time';

const NOW = '2026-03-05T12:00:00.000Z';

describe('time formats', () => {
  it('formats a date', () => {
    expect(formatDate('2026-02-10T08:00:00.000Z')).toBe('Feb 10, 2026');
  });

  it('formats a month and day', () => {
    expect(formatMonthDay('2026-11-27T09:00:00.000Z')).toBe('Nov 27');
  });

  it('formats a time on the 24-hour clock, midnight as 00', () => {
    expect(formatTime('2026-03-05T00:05:00.000Z')).toBe('00:05');
  });

  it('formats a date with a time', () => {
    expect(formatDateTime('2026-03-05T22:16:00.000Z')).toBe('Mar 5, 22:16');
  });
});

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['2026-03-05T11:56:00.000Z', '4 minutes ago'],
    ['2026-03-05T11:59:00.000Z', '1 minute ago'],
    ['2026-03-05T09:00:00.000Z', '3 hours ago'],
    ['2026-03-02T12:00:00.000Z', '3 days ago'],
    ['2026-03-05T11:00:20.000Z', '59 minutes ago'],
    ['2026-03-05T11:00:00.000Z', '1 hour ago'],
    ['2026-03-04T12:10:00.000Z', '23 hours ago'],
    ['2026-03-04T12:00:00.000Z', '1 day ago'],
  ])('says %s was %s', (iso, expected) => {
    expect(timeAgo(iso)).toBe(expected);
  });

  it('says 0 minutes ago for a time less than a minute back', () => {
    expect(timeAgo('2026-03-05T11:59:40.000Z')).toBe('0 minutes ago');
  });

  it('says 0 minutes ago for a time in the future', () => {
    expect(timeAgo('2026-03-05T12:30:00.000Z')).toBe('0 minutes ago');
  });

  it('measures from a given time instead of now', () => {
    expect(timeAgo('2026-03-05T11:56:00.000Z', new Date('2026-03-05T11:58:00.000Z').getTime())).toBe('2 minutes ago');
  });
});

describe('formatDayTime', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes a time of the current day as today', () => {
    expect(formatDayTime('2026-03-05T00:00:00.000Z')).toBe('Today, 00:00');
  });

  it('writes a time of an earlier day with its date', () => {
    expect(formatDayTime('2026-03-04T23:59:00.000Z')).toBe('Mar 4, 23:59');
  });
});

describe('isWithinDay', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is true for a time less than 24 hours back', () => {
    expect(isWithinDay('2026-03-04T12:01:00.000Z')).toBe(true);
  });

  it('is false for a time 24 hours back or more', () => {
    expect(isWithinDay('2026-03-04T12:00:00.000Z')).toBe(false);
  });
});
