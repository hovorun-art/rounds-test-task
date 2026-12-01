import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type {
  AddSnapshotRepositoryRequest,
  AddSnapshotRepositoryResponse,
  CountNotListedSnapshotRepositoryRequest,
  CountNotListedSnapshotRepositoryResponse,
  FindFirstSnapshotRepositoryRequest,
  FindFirstSnapshotRepositoryResponse,
  FindLastSnapshotRepositoryRequest,
  FindLastSnapshotRepositoryResponse,
  FindLatestStartsSnapshotRepositoryResponse,
  FindPollingSnapshotRepositoryRequest,
  FindPollingSnapshotRepositoryResponse,
  FindPreviousSnapshotRepositoryRequest,
  FindPreviousSnapshotRepositoryResponse,
  FinishSnapshotRepositoryRequest,
  FinishSnapshotRepositoryResponse,
  ListSnapshotRepositoryRequest,
  ListSnapshotRepositoryResponse,
  SnapshotRecord,
  SnapshotRepository,
} from '../../domain/snapshot/snapshot-repository.js';

export interface PrismaSnapshotRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter. */
  prisma: PrismaClient;
}

type SnapshotRow = Prisma.SnapshotGetPayload<object>;

const FINISHED = { not: 'POLLING' } as const;

export class PrismaSnapshotRepository implements SnapshotRepository {
  constructor(private readonly d: PrismaSnapshotRepositoryDeps) {}

  async add(req: AddSnapshotRepositoryRequest): Promise<AddSnapshotRepositoryResponse> {
    const row = await this.d.prisma.snapshot.create({ data: { competitorId: req.competitorId, status: 'POLLING', createdAt: req.startedAt } });
    return this.toRecord(row);
  }

  async finish(req: FinishSnapshotRepositoryRequest): Promise<FinishSnapshotRepositoryResponse> {
    const { count } = await this.d.prisma.snapshot.updateMany({
      where: { id: req.id, status: 'POLLING' },
      data: {
        status: 'POLLED',
        fetchedAt: req.fetchedAt,
        outcome: req.outcome,
        failure: req.failure,
        stateId: req.stateId,
        changed: req.changed,
      },
    });
    return count > 0;
  }

  async findLatestStarts(): Promise<FindLatestStartsSnapshotRepositoryResponse> {
    const groups = await this.d.prisma.snapshot.groupBy({ by: ['competitorId'], _max: { createdAt: true } });
    return groups.map((group) => ({ competitorId: group.competitorId, startedAt: group._max.createdAt! }));
  }

  async findPolling(req: FindPollingSnapshotRepositoryRequest): Promise<FindPollingSnapshotRepositoryResponse> {
    const rows = await this.d.prisma.snapshot.findMany({
      where: { status: 'POLLING', ...(req.startedBefore && { createdAt: { lt: req.startedBefore } }) },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => this.toRecord(row));
  }

  async list(req: ListSnapshotRepositoryRequest): Promise<ListSnapshotRepositoryResponse> {
    const direction = req.order === 'OLDEST' ? 'asc' : 'desc';
    const rows = await this.d.prisma.snapshot.findMany({
      where: {
        competitorId: req.competitorId,
        status: FINISHED,
        ...(req.before && { fetchedAt: { lt: req.before } }),
        ...(req.changed && { changed: true }),
      },
      orderBy: [{ fetchedAt: direction }, { id: direction }],
      take: req.limit,
    });
    return rows.map((row) => this.toRecord(row));
  }

  async findPrevious(req: FindPreviousSnapshotRepositoryRequest): Promise<FindPreviousSnapshotRepositoryResponse> {
    const row = await this.d.prisma.snapshot.findFirst({
      where: {
        competitorId: req.competitorId,
        status: FINISHED,
        outcome: { not: 'FAILED' },
        ...(req.beforeId !== undefined && { id: { lt: req.beforeId } }),
      },
      orderBy: { id: 'desc' },
    });
    return row && this.toRecord(row);
  }

  async findFirst(req: FindFirstSnapshotRepositoryRequest): Promise<FindFirstSnapshotRepositoryResponse> {
    const row = await this.d.prisma.snapshot.findFirst({
      where: { competitorId: req.competitorId, status: FINISHED, outcome: { not: 'FAILED' } },
      orderBy: { id: 'asc' },
    });
    return row && this.toRecord(row);
  }

  async findLast(req: FindLastSnapshotRepositoryRequest): Promise<FindLastSnapshotRepositoryResponse> {
    const rows = await this.d.prisma.snapshot.findMany({
      where: { competitorId: { in: req.competitorIds }, status: FINISHED },
      orderBy: [{ competitorId: 'asc' }, { id: 'desc' }],
      distinct: ['competitorId'],
    });
    return rows.map((row) => this.toRecord(row));
  }

  async countNotListed(
    req: CountNotListedSnapshotRepositoryRequest,
  ): Promise<CountNotListedSnapshotRepositoryResponse> {
    return this.d.prisma.snapshot.count({
      where: { competitorId: req.competitorId, status: FINISHED, outcome: 'NOT_LISTED', id: { gte: req.fromId } },
    });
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
