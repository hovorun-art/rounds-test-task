import { describe, expect, it } from 'vitest';
import { RetentionImpl } from './retention.impl.js';

describe('RetentionImpl', () => {
  it('starts the kept days that many days before the given time', () => {
    const retention = new RetentionImpl({ days: 90 });

    expect(retention.startBefore({ time: new Date('2026-12-02T10:00:00.000Z') })).toEqual(
      new Date('2026-09-03T10:00:00.000Z'),
    );
  });
});
