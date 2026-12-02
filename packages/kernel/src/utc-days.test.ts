import { describe, expect, it } from 'vitest';
import { UtcDaysImpl } from './utc-days.js';

describe('UtcDaysImpl', () => {
  it.each([
    ['2026-12-02T13:45:10.000Z', '2026-12-03T00:00:00.000Z'],
    ['2026-12-02T23:59:59.999Z', '2026-12-03T00:00:00.000Z'],
    ['2026-12-03T00:00:00.000Z', '2026-12-04T00:00:00.000Z'],
    ['2026-12-31T08:00:00.000Z', '2027-01-01T00:00:00.000Z'],
  ])('the next midnight after %s is %s', (time, midnight) => {
    expect(new UtcDaysImpl().nextMidnight({ time: new Date(time) })).toEqual(new Date(midnight));
  });

  it('the time ninety days before keeps the time of day', () => {
    expect(new UtcDaysImpl().before({ time: new Date('2026-12-02T13:45:10.000Z'), days: 90 })).toEqual(
      new Date('2026-09-03T13:45:10.000Z'),
    );
  });
});
