import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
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
    if ('newestPerCompetitor' in req) {
      return this.findNewestPerCompetitor(req.where);
    }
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

  /**
   * Prisma runs `distinct` in memory over every match, so this is SQL: one index walk per competitor (on
   * competitor_id, id). Raw SQL bypasses the soft-delete extension, hence the hand-written deleted_at filter.
   */
  private findNewestPerCompetitor(where: {
    competitorId: { in: string[] };
    status?: SnapshotRecord['status'];
  }): Promise<SnapshotRecord[]> {
    const status = where.status === undefined ? Prisma.empty : Prisma.sql`AND s.status = ${where.status}::"PollStatus"`;
    return this.d.prisma.$queryRaw<SnapshotRecord[]>`
      SELECT newest.* FROM unnest(${where.competitorId.in}::text[]) AS competitor(id)
      CROSS JOIN LATERAL (
        SELECT s.id, s.competitor_id AS "competitorId", s.status::text AS status, s.created_at AS "createdAt",
          s.fetched_at AS "fetchedAt", s.outcome::text AS outcome, s.failure::text AS failure,
          s.state_id AS "stateId", s.changed
        FROM snapshots s
        WHERE s.competitor_id = competitor.id AND s.deleted_at IS NULL ${status}
        ORDER BY s.id DESC
        LIMIT 1
      ) AS newest`;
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
