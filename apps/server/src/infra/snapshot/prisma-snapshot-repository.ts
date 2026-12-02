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

  /**
   * Raw SQL, an exception to plain CRUD: one statement inserts the poll only while its competitor is tracked and holds
   * the competitor row FOR SHARE meanwhile, so a removal committing at the same moment is never missed.
   */
  async create(req: CreateSnapshotRepositoryRequest): Promise<CreateSnapshotRepositoryResponse> {
    const startedAt = this.utc(req.startedAt);
    const rows = await this.d.prisma.$queryRaw<SnapshotRecord[]>`
      INSERT INTO snapshots (competitor_id, status, created_at, updated_at)
      SELECT c.id, 'POLLING'::"PollStatus",${startedAt}, ${startedAt}
      FROM competitors c
      WHERE c.id = ${req.competitorId} AND c.deleted_at IS NULL
      FOR SHARE OF c
      RETURNING id, competitor_id AS "competitorId", status::text AS status, created_at AS "createdAt",
        fetched_at AS "fetchedAt", outcome::text AS outcome, failure::text AS failure, state_id AS "stateId", changed`;
    return rows[0] ?? null;
  }

  async find(req: FindSnapshotRepositoryRequest): Promise<FindSnapshotRepositoryResponse> {
    if ('newestPerCompetitor' in req) {
      return this.findNewestPerCompetitor(req);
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
   * Prisma runs `distinct` in memory over every match, so this is SQL: one index walk per competitor or anchor (on
   * competitor_id, created_at). Ordered by created_at, the partition key, Postgres reads the day partitions newest first
   * and stops at the first day that holds a match, instead of merging all of them. A competitor has one poll in progress
   * at a time, so its polls start in the order of their ids. Raw SQL bypasses the soft-delete extension, hence the
   * hand-written deleted_at filter.
   */
  private findNewestPerCompetitor(
    req: Extract<FindSnapshotRepositoryRequest, { newestPerCompetitor: true }>,
  ): Promise<SnapshotRecord[]> {
    const { where } = req;
    const status = where.status === undefined ? Prisma.empty : Prisma.sql`AND s.status = ${where.status}::"PollStatus"`;
    const [source, olderThan] =
      'anchors' in where
        ? [
            Prisma.sql`unnest(${where.anchors.map((anchor) => anchor.competitorId)}::text[],
              ${where.anchors.map((anchor) => anchor.idLt)}::bigint[]) AS anchor(id, id_lt)`,
            Prisma.sql`AND s.id < anchor.id_lt`,
          ]
        : [Prisma.sql`unnest(${where.competitorId.in}::text[]) AS anchor(id)`, Prisma.empty];
    const startedSince =
      where.createdAt === undefined ? Prisma.empty : Prisma.sql`AND s.created_at >= ${this.utc(where.createdAt.gte)}`;
    const changed = where.changed === undefined ? Prisma.empty : Prisma.sql`AND s.changed`;
    const outcome =
      where.outcome === undefined ? Prisma.empty : Prisma.sql`AND s.outcome <> ${where.outcome.not}::"PollOutcome"`;
    const direction = req.direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    return this.d.prisma.$queryRaw<SnapshotRecord[]>`
      SELECT newest.* FROM ${source}
      CROSS JOIN LATERAL (
        SELECT s.id, s.competitor_id AS "competitorId", s.status::text AS status, s.created_at AS "createdAt",
          s.fetched_at AS "fetchedAt", s.outcome::text AS outcome, s.failure::text AS failure,
          s.state_id AS "stateId", s.changed
        FROM snapshots s
        WHERE s.competitor_id = anchor.id AND s.deleted_at IS NULL ${startedSince} ${status} ${changed} ${outcome} ${olderThan}
        ORDER BY s.created_at ${direction}
        LIMIT ${req.limit}
      ) AS newest`;
  }

  /** A time as a UTC `timestamp`, the way Prisma stores its dates. */
  private utc(time: Date): Prisma.Sql {
    return Prisma.sql`(${time.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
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
