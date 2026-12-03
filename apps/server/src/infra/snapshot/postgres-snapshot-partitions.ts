import { DAY_MS } from '@competitor-pulse/kernel';
import type {
  DeleteOldBannersSnapshotPartitionsRequest,
  DeleteOldBannersSnapshotPartitionsResponse,
  DeleteUnusedStatesSnapshotPartitionsRequest,
  DeleteUnusedStatesSnapshotPartitionsResponse,
  ExpireDaysSnapshotPartitionsRequest,
  ExpireDaysSnapshotPartitionsResponse,
  MakeDaysSnapshotPartitionsRequest,
  MakeDaysSnapshotPartitionsResponse,
  SnapshotPartitions,
} from '../../domain/snapshot/snapshot-partitions.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

export interface PostgresSnapshotPartitionsDeps {
  /** The client with the soft-delete extension; this adapter writes raw SQL, which the extension does not touch. */
  prisma: PrismaClient;
}

/** The transaction client of `$transaction`. */
type Transaction = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/** The advisory lock only one server process holds while it changes partitions. */
const ADVISORY_LOCK_KEY = 727401;
/** A lock that is not free this soon fails the run, so a detach never holds up the inserts for long. */
const LOCK_TIMEOUT_MS = 5000;
/** Listing states deleted by one statement. */
const STATE_BATCH_SIZE = 1000;
const PARTITION_NAME = /^snapshots_(\d{4})_(\d{2})_(\d{2})$/;

/**
 * Raw SQL on purpose (an exception to the repository rules, see `backend.md`): Prisma cannot express partitions, and
 * an expired day is hard-deleted. Day names come only from `YYYY-MM-DD` strings made here, never from input.
 */
export class PostgresSnapshotPartitions implements SnapshotPartitions {
  constructor(private readonly d: PostgresSnapshotPartitionsDeps) {}

  makeDays(req: MakeDaysSnapshotPartitionsRequest): Promise<MakeDaysSnapshotPartitionsResponse> {
    const first = Math.floor(req.today.getTime() / DAY_MS);
    const wanted = Array.from({ length: req.daysAhead + 1 }, (_, ahead) => this.dayOf((first + ahead) * DAY_MS));
    return this.locked(async (transaction) => {
      const existing = new Set(await this.existingDays(transaction));
      const made = wanted.filter((day) => !existing.has(day));
      for (const day of made) {
        const next = this.dayOf(Date.parse(day) + DAY_MS);
        await transaction.$executeRawUnsafe(
          `CREATE TABLE ${this.nameOf(day)} PARTITION OF snapshots FOR VALUES FROM ('${day}') TO ('${next}')`,
        );
      }
      return { made };
    });
  }

  async expireDays(req: ExpireDaysSnapshotPartitionsRequest): Promise<ExpireDaysSnapshotPartitionsResponse> {
    const days = await this.existingDays(this.d.prisma);
    const expired = days.filter((day) => Date.parse(day) + DAY_MS <= req.before.getTime());
    const dropped: string[] = [];
    for (const day of expired) {
      if (await this.expireDay(day)) {
        dropped.push(day);
      }
    }
    return { expired: dropped };
  }

  async deleteUnusedStates(
    req: DeleteUnusedStatesSnapshotPartitionsRequest,
  ): Promise<DeleteUnusedStatesSnapshotPartitionsResponse> {
    const before = req.before.toISOString();
    let deleted = 0;
    let batch: number;
    do {
      // The used_at test sits on the deleted row too: Postgres rechecks it there against a poll's mark made meanwhile.
      batch = await this.locked((transaction) =>
        transaction.$executeRaw`
          DELETE FROM listing_states ls
          WHERE ls.used_at < (${before}::timestamptz AT TIME ZONE 'UTC')
            AND ls.id IN (
              SELECT u.id FROM listing_states u
              WHERE u.used_at < (${before}::timestamptz AT TIME ZONE 'UTC')
                AND NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.state_id = u.id)
                AND NOT EXISTS (SELECT 1 FROM change_summaries c WHERE c.before_state_id = u.id OR c.after_state_id = u.id)
              LIMIT ${STATE_BATCH_SIZE})`,
      );
      deleted += batch;
    } while (batch === STATE_BATCH_SIZE);
    return { deleted };
  }

  /** One statement: Postgres rechecks last_seen_at on a row a poll marked meanwhile, and keeps it. */
  async deleteOldBanners(req: DeleteOldBannersSnapshotPartitionsRequest): Promise<DeleteOldBannersSnapshotPartitionsResponse> {
    const before = req.before.toISOString();
    const deleted = await this.locked(
      (transaction) =>
        transaction.$executeRaw`DELETE FROM banners WHERE last_seen_at < (${before}::timestamptz AT TIME ZONE 'UTC')`,
    );
    return { deleted };
  }

  /** False when another process dropped the day meanwhile. */
  private expireDay(day: string): Promise<boolean> {
    const next = this.dayOf(Date.parse(day) + DAY_MS);
    return this.locked(async (transaction) => {
      if (!(await this.existingDays(transaction)).includes(day)) {
        return false;
      }
      await transaction.$executeRaw`
        DELETE FROM change_summaries
        WHERE snapshot_created_at >= ${day}::timestamp AND snapshot_created_at < ${next}::timestamp`;
      await transaction.$executeRawUnsafe(`ALTER TABLE snapshots DETACH PARTITION ${this.nameOf(day)}`);
      await transaction.$executeRawUnsafe(`DROP TABLE ${this.nameOf(day)}`);
      return true;
    });
  }

  /** Runs `work` in a transaction that holds the advisory lock, and fails rather than wait long for a table lock. */
  private locked<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
    return this.d.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRawUnsafe(`SET LOCAL lock_timeout = ${LOCK_TIMEOUT_MS}`);
        await transaction.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEY})`);
        return work(transaction);
      },
      { timeout: 60_000 },
    );
  }

  /** The UTC days (`YYYY-MM-DD`) that have a partition. */
  private async existingDays(client: Pick<PrismaClient, '$queryRaw'>): Promise<string[]> {
    const rows = await client.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = 'snapshots'::regclass`;
    return rows.flatMap(({ name }) => {
      const match = PARTITION_NAME.exec(name);
      return match ? [`${match[1]}-${match[2]}-${match[3]}`] : [];
    });
  }

  private dayOf(time: number): string {
    return new Date(time).toISOString().slice(0, 10);
  }

  private nameOf(day: string): string {
    return `snapshots_${day.replaceAll('-', '_')}`;
  }
}
