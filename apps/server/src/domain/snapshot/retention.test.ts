import { describe, expect, it } from 'vitest';
import { Retention } from './retention.js';

describe('Retention', () => {
  it('starts the kept days that many days before the given time', () => {
    const retention = new Retention({ days: 90 });

    expect(retention.startBefore({ time: new Date('2026-12-02T10:00:00.000Z') })).toEqual(
      new Date('2026-09-03T10:00:00.000Z'),
    );
  });
});
