import { describe, expect, it } from 'vitest';
import { BannerListSchema } from './banner.js';

describe('BannerListSchema', () => {
  it('accepts banners with their last-seen time in UTC', () => {
    const banners = [{ text: 'Spring sale', lastSeenAt: '2026-12-03T10:05:00.000Z' }];

    expect(BannerListSchema.parse(banners)).toEqual(banners);
  });

  it('accepts no banners', () => {
    expect(BannerListSchema.parse([])).toEqual([]);
  });

  it.each([
    ['without a last-seen time', { text: 'Spring sale' }, [0, 'lastSeenAt']],
    ['with a null last-seen time', { text: 'Spring sale', lastSeenAt: null }, [0, 'lastSeenAt']],
    ['with a time not in UTC', { text: 'Spring sale', lastSeenAt: '2026-12-03T12:05:00+02:00' }, [0, 'lastSeenAt']],
    ['with a local time without an offset', { text: 'Spring sale', lastSeenAt: '2026-12-03T10:05:00' }, [0, 'lastSeenAt']],
    ['with a last-seen time that is not a time', { text: 'Spring sale', lastSeenAt: 'yesterday' }, [0, 'lastSeenAt']],
    ['without a text', { lastSeenAt: '2026-12-03T10:05:00.000Z' }, [0, 'text']],
    ['with a text that is not a string', { text: 42, lastSeenAt: '2026-12-03T10:05:00.000Z' }, [0, 'text']],
    ['with a null text', { text: null, lastSeenAt: '2026-12-03T10:05:00.000Z' }, [0, 'text']],
  ])('refuses a banner %s', (_case, banner, path) => {
    const result = BannerListSchema.safeParse([banner]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });
});
