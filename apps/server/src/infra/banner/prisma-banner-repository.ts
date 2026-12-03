import type { PrismaClient } from '../../generated/prisma/client.js';
import type {
  BannerRepository,
  CreateBannerRepositoryRequest,
  CreateBannerRepositoryResponse,
  FindBannerRepositoryRequest,
  FindBannerRepositoryResponse,
  UpdateBannerRepositoryRequest,
  UpdateBannerRepositoryResponse,
} from '../../domain/banner/banner-repository.js';

export interface PrismaBannerRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter. */
  prisma: PrismaClient;
}

const RECORD = { competitorId: true, text: true, lastSeenAt: true } as const;

export class PrismaBannerRepository implements BannerRepository {
  constructor(private readonly d: PrismaBannerRepositoryDeps) {}

  /** Null when the competitor already has the text: the insert skips the row on the unique key. */
  async create(req: CreateBannerRepositoryRequest): Promise<CreateBannerRepositoryResponse> {
    const [banner] = await this.d.prisma.banner.createManyAndReturn({ data: [req], skipDuplicates: true, select: RECORD });
    return banner ?? null;
  }

  find(req: FindBannerRepositoryRequest): Promise<FindBannerRepositoryResponse> {
    return this.d.prisma.banner.findMany({
      where: req.where,
      orderBy: { [req.order.by]: req.order.direction },
      select: RECORD,
    });
  }

  async update(req: UpdateBannerRepositoryRequest): Promise<UpdateBannerRepositoryResponse> {
    const { count } = await this.d.prisma.banner.updateMany({ where: req.where, data: req.data });
    return count;
  }
}
