import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  CompetitorRepository,
  CreateCompetitorRepositoryRequest,
  CreateCompetitorRepositoryResponse,
  FindCompetitorRepositoryRequest,
  FindCompetitorRepositoryResponse,
  ListCompetitorRepositoryResponse,
  RemoveCompetitorRepositoryRequest,
  RemoveCompetitorRepositoryResponse,
  UpdateCompetitorRepositoryRequest,
  UpdateCompetitorRepositoryResponse,
} from '../../domain/competitor/competitor-repository.js';

export interface PrismaCompetitorRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter and the soft delete. */
  prisma: PrismaClient;
}

const COMPETITOR_FIELDS = { id: true, createdAt: true } as const;

export class PrismaCompetitorRepository implements CompetitorRepository {
  constructor(private readonly d: PrismaCompetitorRepositoryDeps) {}

  async create(req: CreateCompetitorRepositoryRequest): Promise<CreateCompetitorRepositoryResponse> {
    try {
      return await this.d.prisma.competitor.create({ data: { id: req.id }, select: COMPETITOR_FIELDS });
    } catch (error) {
      if (this.hasCode(error, 'P2002')) {
        return null;
      }
      throw error;
    }
  }

  async update(req: UpdateCompetitorRepositoryRequest): Promise<UpdateCompetitorRepositoryResponse> {
    const [competitor] = await this.d.prisma.competitor.updateManyAndReturn({
      where: req.deleted ? { id: req.id, deletedAt: { not: null } } : { id: req.id },
      data: req.data,
      select: COMPETITOR_FIELDS,
    });
    return competitor ?? null;
  }

  async remove(req: RemoveCompetitorRepositoryRequest): Promise<RemoveCompetitorRepositoryResponse> {
    try {
      await this.d.prisma.competitor.delete({ where: { id: req.id } });
      return true;
    } catch (error) {
      if (this.hasCode(error, 'P2025')) {
        return false;
      }
      throw error;
    }
  }

  find(req: FindCompetitorRepositoryRequest): Promise<FindCompetitorRepositoryResponse> {
    return this.d.prisma.competitor.findFirst({ where: { id: req.id }, select: COMPETITOR_FIELDS });
  }

  list(): Promise<ListCompetitorRepositoryResponse> {
    return this.d.prisma.competitor.findMany({ orderBy: { id: 'asc' }, select: COMPETITOR_FIELDS });
  }

  private hasCode(error: unknown, code: string): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
  }
}
