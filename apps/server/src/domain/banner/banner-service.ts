import type { BannerList } from '@competitor-pulse/contracts';

export interface SeeBannerServiceRequest {
  competitorId: string;
  /** The normalized text of the banner. */
  text: string;
  /** The start of the listed poll that showed it. */
  seenAt: Date;
}
export type SeeBannerServiceResponse = void;

export interface RecentBannerServiceRequest {
  competitorId: string;
}
/** The banners last seen within the last 24 hours, newest first. */
export type RecentBannerServiceResponse = BannerList;

/** The promo banners competitors show, kept apart from their listings. */
export interface BannerService {
  /** Marks the banner seen at `seenAt`, adding it when the text is new; a newer sighting on it is kept. */
  see(req: SeeBannerServiceRequest): Promise<SeeBannerServiceResponse>;
  /** @throws CompetitorNotTrackedError when the id is not tracked now. */
  recent(req: RecentBannerServiceRequest): Promise<RecentBannerServiceResponse>;
}

export const BANNER_SERVICE = Symbol('BannerService');
