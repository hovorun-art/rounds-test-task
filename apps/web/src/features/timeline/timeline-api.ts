import {
  type BannerList,
  BannerListSchema,
  type CurrentListing,
  CurrentListingSchema,
  type PricePointList,
  PricePointListSchema,
  type SnapshotList,
  SnapshotListSchema,
  type SnapshotListQuery,
} from '@competitor-pulse/contracts';
import { send } from '../competitors/competitors-api';

export const PAGE_SIZE = 100;

function competitorPath(id: string): string {
  return `/api/competitors/${encodeURIComponent(id)}`;
}

/** One page of finished polls, newest first; `before` is the finish time of the last poll of the page before. */
export async function listSnapshots(id: string, query: Pick<SnapshotListQuery, 'before' | 'changed'>): Promise<SnapshotList> {
  const params = new URLSearchParams();
  if (query.before) params.set('before', query.before);
  if (query.changed) params.set('changed', 'true');
  const response = await send(`${competitorPath(id)}/snapshots?${params}`);
  return SnapshotListSchema.parse(await response.json());
}

export async function listPrices(id: string): Promise<PricePointList> {
  const response = await send(`${competitorPath(id)}/prices`);
  return PricePointListSchema.parse(await response.json());
}

export async function getCurrentListing(id: string): Promise<CurrentListing> {
  const response = await send(`${competitorPath(id)}/current`);
  return CurrentListingSchema.parse(await response.json());
}

/** The promo banners seen in the last 24 hours, newest first. */
export async function listBanners(id: string): Promise<BannerList> {
  const response = await send(`${competitorPath(id)}/banners`);
  return BannerListSchema.parse(await response.json());
}
