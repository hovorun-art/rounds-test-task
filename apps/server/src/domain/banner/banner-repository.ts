export interface BannerRecord {
  competitorId: string;
  text: string;
  lastSeenAt: Date;
}

export type CreateBannerRepositoryRequest = BannerRecord;
/** Null when the competitor already has a banner with this text. */
export type CreateBannerRepositoryResponse = BannerRecord | null;

export interface FindBannerRepositoryRequest {
  where: { competitorId: string; lastSeenAt?: { gte: Date } };
  order: { by: 'lastSeenAt'; direction: 'desc' };
}
/** The banners that are not deleted and match. */
export type FindBannerRepositoryResponse = BannerRecord[];

export interface UpdateBannerRepositoryRequest {
  /** One banner by its competitor and text, only while it was last seen before `lastSeenAt.lt`. */
  where: { competitorId: string; text: string; lastSeenAt: { lt: Date } };
  data: { lastSeenAt: Date };
}
/** The number of banners changed: 0 or 1. */
export type UpdateBannerRepositoryResponse = number;

/** The banners table, plain CRUD. */
export interface BannerRepository {
  create(req: CreateBannerRepositoryRequest): Promise<CreateBannerRepositoryResponse>;
  find(req: FindBannerRepositoryRequest): Promise<FindBannerRepositoryResponse>;
  update(req: UpdateBannerRepositoryRequest): Promise<UpdateBannerRepositoryResponse>;
}

export const BANNER_REPOSITORY = Symbol('BannerRepository');
