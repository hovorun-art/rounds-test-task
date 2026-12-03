import { z } from 'zod';

/** A promo banner of a competitor and when a listed poll last showed it. */
export const BannerSchema = z.object({
  text: z.string(),
  lastSeenAt: z.iso.datetime(),
});

export const BannerListSchema = z.array(BannerSchema);

export type Banner = z.infer<typeof BannerSchema>;
export type BannerList = z.infer<typeof BannerListSchema>;
