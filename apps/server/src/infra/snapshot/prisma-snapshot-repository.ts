import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type {
  CountSnapshotRepositoryRequest,
  CountSnapshotRepositoryResponse,
  CreateSnapshotRepositoryRequest,
  CreateSnapshotRepositoryResponse,
  FindSnapshotRepositoryRequest,
  FindSnapshotRepositoryResponse,
  SnapshotRecord,
  SnapshotRepository,
  UpdateSnapshotRepositoryRequest,
  UpdateSnapshotRepositoryResponse,
} from '../../domain/snapshot/snapshot-repository.js';

export interface PrismaSnapshotRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter. */
  prisma: PrismaClient;
}

type SnapshotRow = Prisma.SnapshotGetPayload<object>;

export class PrismaSnapshotRepository implements SnapshotRepository {
  constructor(private readonly d: PrismaSnapshotRepositoryDeps) {}

  async create(req: CreateSnapshotRepositoryRequest): Promise<CreateSnapshotRepositoryResponse> {
    const row = await this.d.prisma.snapshot.create({
      data: { competitorId: req.competitorId, status: 'POLLING', createdAt: req.startedAt },
    });
    return this.toRecord(row);
  }

  async find(req: FindSnapshotRepositoryRequest): Promise<FindSnapshotRepositoryResponse> {
    const { by, direction } = req.order ?? { by: 'id', direction: 'asc' };
    const rows = await this.d.prisma.snapshot.findMany({
      where: req.where,
      orderBy: by === 'id' ? { id: direction } : [{ [by]: direction }, { id: direction }],
      take: req.limit,
    });
    return rows.map((row) => this.toRecord(row));
  }

  async update(req: UpdateSnapshotRepositoryRequest): Promise<UpdateSnapshotRepositoryResponse> {
    const { count } = await this.d.prisma.snapshot.updateMany({ where: req.where, data: req.data });
    return count;
  }

  count(req: CountSnapshotRepositoryRequest): Promise<CountSnapshotRepositoryResponse> {
    return this.d.prisma.snapshot.count({ where: req.where });
  }

  private toRecord(row: SnapshotRow): SnapshotRecord {
    return {
      id: row.id,
      competitorId: row.competitorId,
      status: row.status,
      createdAt: row.createdAt,
      fetchedAt: row.fetchedAt,
      outcome: row.outcome,
      failure: row.failure,
      stateId: row.stateId,
      changed: row.changed,
    };
  }
}
