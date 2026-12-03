import { UtcDaysImpl, type Clock } from '@competitor-pulse/kernel';
import type { BannerRepository, UpdateBannerRepositoryRequest } from '../../domain/banner/banner-repository.js';
import type {
  BannerService,
  RecentBannerServiceRequest,
  RecentBannerServiceResponse,
  SeeBannerServiceRequest,
  SeeBannerServiceResponse,
} from '../../domain/banner/banner-service.js';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';

export interface BannerServiceImplDeps {
  banners: BannerRepository;
  competitors: CompetitorRepository;
  clock: Clock;
}

export class BannerServiceImpl implements BannerService {
  private readonly days = new UtcDaysImpl();

  constructor(private readonly d: BannerServiceImplDeps) {}

  /** Moves the banner forward, or adds it; when a poll added it first meanwhile, moves that one forward. */
  async see(req: SeeBannerServiceRequest): Promise<SeeBannerServiceResponse> {
    const moved: UpdateBannerRepositoryRequest = {
      where: { competitorId: req.competitorId, text: req.text, lastSeenAt: { lt: req.seenAt } },
      data: { lastSeenAt: req.seenAt },
    };
    if ((await this.d.banners.update(moved)) > 0) {
      return;
    }
    // Null: the text is held already, by a newer sighting or by a poll that added it meanwhile.
    if ((await this.d.banners.create({ competitorId: req.competitorId, text: req.text, lastSeenAt: req.seenAt })) === null) {
      await this.d.banners.update(moved);
    }
  }

  async recent(req: RecentBannerServiceRequest): Promise<RecentBannerServiceResponse> {
    if ((await this.d.competitors.find({ where: { id: req.competitorId } })).length === 0) {
      throw new CompetitorNotTrackedError({ id: req.competitorId });
    }
    const banners = await this.d.banners.find({
      where: { competitorId: req.competitorId, lastSeenAt: { gte: this.days.before({ time: this.d.clock.now(), days: 1 }) } },
      order: { by: 'lastSeenAt', direction: 'desc' },
    });
    return banners.map((banner) => ({ text: banner.text, lastSeenAt: banner.lastSeenAt.toISOString() }));
  }
}
