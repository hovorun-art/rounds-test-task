import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  ChangeSummaryRecord,
  ChangeSummaryRepository,
  CreateChangeSummaryRepositoryRequest,
  CreateChangeSummaryRepositoryResponse,
  FindChangeSummaryRepositoryRequest,
  FindChangeSummaryRepositoryResponse,
  ParkChangeSummaryRepositoryRequest,
  ParkChangeSummaryRepositoryResponse,
  TakeChangeSummaryRepositoryRequest,
  TakeChangeSummaryRepositoryResponse,
  UpdateChangeSummaryRepositoryRequest,
  UpdateChangeSummaryRepositoryResponse,
} from '../../domain/summary/change-summary-repository.js';

export interface PrismaChangeSummaryRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter of the plain calls. */
  prisma: PrismaClient;
}

type ChangeSummaryRow = Prisma.ChangeSummaryGetPayload<object>;

/**
 * Plain CRUD through Prisma; `take` and `park` are raw SQL, one statement per outcome over every row they touch.
 * Raw SQL bypasses the soft-delete extension, hence the hand-written `deleted_at IS NULL` filters.
 */
export class PrismaChangeSummaryRepository implements ChangeSummaryRepository {
  constructor(private readonly d: PrismaChangeSummaryRepositoryDeps) {}

  async create(req: CreateChangeSummaryRepositoryRequest): Promise<CreateChangeSummaryRepositoryResponse> {
    try {
      const row = await this.d.prisma.changeSummary.create({
        data: {
          snapshotId: req.snapshotId,
          snapshotCreatedAt: req.snapshotCreatedAt,
          beforeStateId: req.beforeStateId,
          afterStateId: req.afterStateId,
          kinds: req.kinds,
          source: req.source,
          status: req.status,
          text: req.text,
        },
      });
      return this.toRecord(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  async find(req: FindChangeSummaryRepositoryRequest): Promise<FindChangeSummaryRepositoryResponse> {
    const rows = await this.d.prisma.changeSummary.findMany({
      where: req.where,
      orderBy: { id: 'asc' },
      take: req.limit,
    });
    return rows.map((row) => this.toRecord(row));
  }

  async update(req: UpdateChangeSummaryRepositoryRequest): Promise<UpdateChangeSummaryRepositoryResponse> {
    const { count } = await this.d.prisma.changeSummary.updateMany({
      where: req.where,
      data: req.data,
    });
    return count;
  }

  async take(req: TakeChangeSummaryRepositoryRequest): Promise<TakeChangeSummaryRepositoryResponse> {
    const rows = await this.d.prisma.$queryRaw<ChangeSummaryRecord[]>`
      UPDATE change_summaries cs
      SET next_attempt_at = ${this.utc(req.leaseUntil)}, attempts = cs.attempts + 1, updated_at = ${this.utc(req.now)}
      WHERE cs.id IN (
        SELECT c.id
        FROM change_summaries c
        JOIN snapshots s ON s.id = c.snapshot_id AND s.created_at = c.snapshot_created_at AND s.deleted_at IS NULL
        JOIN competitors k ON k.id = s.competitor_id AND k.deleted_at IS NULL
        WHERE c.status = 'PENDING' AND c.deleted_at IS NULL AND c.next_attempt_at <= ${this.utc(req.now)}
        ORDER BY c.snapshot_id
        LIMIT ${req.limit}
        FOR UPDATE OF c SKIP LOCKED
      )
      RETURNING cs.id, cs.snapshot_id AS "snapshotId", cs.snapshot_created_at AS "snapshotCreatedAt",
        cs.before_state_id AS "beforeStateId", cs.after_state_id AS "afterStateId", cs.kinds::text[] AS kinds,
        cs.source::text AS source, cs.status::text AS status,
        cs.text, cs.attempts, cs.next_attempt_at AS "nextAttemptAt"`;
    return rows.sort((a, b) => (a.snapshotId < b.snapshotId ? -1 : 1));
  }

  async park(req: ParkChangeSummaryRepositoryRequest): Promise<ParkChangeSummaryRepositoryResponse> {
    const capReached = await this.d.prisma.$executeRaw`
      UPDATE change_summaries c
      SET status = 'CAP_REACHED', updated_at = ${this.utc(req.now)}
      FROM snapshots s, competitors k
      WHERE ${this.parkable(req.now)} AND s.fetched_at < ${this.utc(req.olderThan)}`;
    const waiting = await this.d.prisma.$executeRaw`
      UPDATE change_summaries c
      SET next_attempt_at = ${this.utc(req.waitUntil)}, updated_at = ${this.utc(req.now)}
      FROM snapshots s, competitors k
      WHERE ${this.parkable(req.now)}`;
    return { capReached, waiting };
  }

  /** The rows to park: due (so not leased), written by the LLM, of a tracked competitor. */
  private parkable(now: Date): Prisma.Sql {
    return Prisma.sql`s.id = c.snapshot_id AND s.created_at = c.snapshot_created_at AND k.id = s.competitor_id
      AND c.status = 'PENDING' AND c.source = 'LLM' AND c.next_attempt_at <= ${this.utc(now)}
      AND c.deleted_at IS NULL AND s.deleted_at IS NULL AND k.deleted_at IS NULL`;
  }

  /** A time as a UTC `timestamp`, the way Prisma stores its dates. */
  private utc(time: Date): Prisma.Sql {
    return Prisma.sql`(${time.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  }

  private toRecord(row: ChangeSummaryRow): ChangeSummaryRecord {
    return {
      id: row.id,
      snapshotId: row.snapshotId,
      snapshotCreatedAt: row.snapshotCreatedAt,
      beforeStateId: row.beforeStateId,
      afterStateId: row.afterStateId,
      kinds: row.kinds,
      source: row.source,
      status: row.status,
      text: row.text,
      attempts: row.attempts,
      nextAttemptAt: row.nextAttemptAt,
    };
  }
}
