import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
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

  async create(req: CreateBannerRepositoryRequest): Promise<CreateBannerRepositoryResponse> {
    try {
      return await this.d.prisma.banner.create({ data: req, select: RECORD });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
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
