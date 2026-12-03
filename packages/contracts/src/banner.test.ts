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
    ['without a last-seen time', { text: 'Spring sale' }],
    ['with a time not in UTC', { text: 'Spring sale', lastSeenAt: '2026-12-03T12:05:00+02:00' }],
    ['with a last-seen time that is not a time', { text: 'Spring sale', lastSeenAt: 'yesterday' }],
    ['without a text', { lastSeenAt: '2026-12-03T10:05:00.000Z' }],
  ])('refuses a banner %s', (_case, banner) => {
    expect(BannerListSchema.safeParse([banner]).success).toBe(false);
  });
});
