import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  CompetitorRepository,
  CreateCompetitorRepositoryRequest,
  CreateCompetitorRepositoryResponse,
  ListTrackedCompetitorRepositoryResponse,
  RemoveCompetitorRepositoryRequest,
  RemoveCompetitorRepositoryResponse,
  TrackAgainCompetitorRepositoryRequest,
  TrackAgainCompetitorRepositoryResponse,
} from '../../domain/competitor/competitor-repository.js';

export interface PrismaCompetitorRepositoryDeps {
  prisma: PrismaClient;
}

const COMPETITOR_FIELDS = { id: true, addedAt: true } as const;

export class PrismaCompetitorRepository implements CompetitorRepository {
  constructor(private readonly d: PrismaCompetitorRepositoryDeps) {}

  async create(req: CreateCompetitorRepositoryRequest): Promise<CreateCompetitorRepositoryResponse> {
    try {
      return await this.d.prisma.competitor.create({ data: req, select: COMPETITOR_FIELDS });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  listTracked(): Promise<ListTrackedCompetitorRepositoryResponse> {
    return this.d.prisma.competitor.findMany({
      where: { removedAt: null },
      orderBy: { id: 'asc' },
      select: COMPETITOR_FIELDS,
    });
  }

  async trackAgain(req: TrackAgainCompetitorRepositoryRequest): Promise<TrackAgainCompetitorRepositoryResponse> {
    const { count } = await this.d.prisma.competitor.updateMany({
      where: { id: req.id, removedAt: { not: null } },
      data: { addedAt: req.addedAt, removedAt: null },
    });
    return count === 1 ? { id: req.id, addedAt: req.addedAt } : null;
  }

  async remove(req: RemoveCompetitorRepositoryRequest): Promise<RemoveCompetitorRepositoryResponse> {
    const { count } = await this.d.prisma.competitor.updateMany({
      where: { id: req.id, removedAt: null },
      data: { removedAt: req.removedAt },
    });
    return count === 1;
  }
}
