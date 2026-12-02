import { UtcDaysImpl } from '@competitor-pulse/kernel';
import type { Client } from 'pg';
import { PlanReader } from './plan-reader.js';

export interface MeasurementsDeps {
  client: Client;
}

export interface MeasurementsParams {
  /** The clock time the server started at. */
  startedAt: Date;
  /** The clock time the run ended at. */
  endedAt: Date;
  /** The first UTC midnight after the start. */
  midnight: Date;
  retentionDays: number;
  /** Requests a second the source allows. */
  sourceRate: number;
  sourceUrl: string;
  apiUrl: string;
}

export interface TimedRead {
  name: string;
  plan: string[];
  partitionsScanned: number;
  executionMs: number;
}

export interface Snapshot {
  partitions: string[];
  llmUsage: { day: string; calls: number }[];
}

export interface TableSize {
  name: string;
  rows: number;
  dataBytes: number;
  indexBytes: number;
}

export interface RunMeasurements {
  pollsPerMinute: { min: number; mean: number; max: number };
  pollsPerCompetitor: { polls: number; competitors: number }[];
  notPolled: number;
  overdueSeconds: number;
  requests: { total: number; byStatus: Record<string, number>; budget: number };
  newSummariesByStatus: Record<string, number>;
  expiredSummariesLeft: number;
  sizes: TableSize[];
  reads: TimedRead[];
  apiMs: { name: string; medianMs: number }[];
}

const SAMPLE = 50;

/** What `capacity:check` reads from the database, the source and the API once the server has run. */
export class Measurements {
  private readonly plans = new PlanReader();

  constructor(
    private readonly d: MeasurementsDeps,
    private readonly p: MeasurementsParams,
  ) {}

  /** The partitions and the LLM usage of the moment: taken before the server starts and after the run. */
  async snapshot(): Promise<Snapshot> {
    const partitions = await this.d.client.query<{ name: string }>(
      `SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = 'snapshots'::regclass ORDER BY 1`,
    );
    const usage = await this.d.client.query<{ day: string; calls: number }>(
      'SELECT day::text, calls FROM llm_usage ORDER BY day DESC LIMIT 3',
    );
    return { partitions: partitions.rows.map((row) => row.name), llmUsage: usage.rows };
  }

  async measure(): Promise<RunMeasurements> {
    const sample = await this.sampleCompetitors();
    return {
      ...(await this.polling()),
      requests: await this.requests(),
      newSummariesByStatus: await this.newSummaries(),
      expiredSummariesLeft: await this.expiredSummariesLeft(),
      sizes: await this.sizes(),
      reads: await this.reads(sample),
      apiMs: await this.apiTimes(sample),
    };
  }

  private async polling() {
    const { client } = this.d;
    const since = this.p.startedAt.toISOString();
    const minutes = await client.query<{ polls: number }>(
      `SELECT count(*)::int AS polls FROM snapshots WHERE created_at >= $1::timestamp
       GROUP BY date_trunc('minute', created_at) ORDER BY date_trunc('minute', created_at)`,
      [since],
    );
    const whole = minutes.rows.length > 2 ? minutes.rows.slice(1, -1) : minutes.rows;
    const counts = whole.map((row) => row.polls);
    const perCompetitor = await client.query<{ polls: number; competitors: number }>(
      `SELECT n AS polls, count(*)::int AS competitors
       FROM (SELECT count(*)::int AS n FROM snapshots WHERE created_at >= $1::timestamp GROUP BY competitor_id) t
       GROUP BY n ORDER BY n`,
      [since],
    );
    const total = await client.query<{ total: number }>('SELECT count(*)::int AS total FROM competitors WHERE deleted_at IS NULL');
    const oldest = await client.query<{ oldest: number | null }>(
      `SELECT extract(epoch FROM min(last))::float8 AS oldest FROM (
         SELECT max(created_at) AS last FROM snapshots WHERE created_at >= $1::timestamp - interval '1 day' GROUP BY competitor_id
       ) t`,
      [since],
    );
    const polled = perCompetitor.rows.reduce((sum, row) => sum + row.competitors, 0);
    const oldestPoll = oldest.rows[0]!.oldest;
    return {
      pollsPerMinute: {
        min: counts.length === 0 ? 0 : Math.min(...counts),
        mean: counts.reduce((sum, count) => sum + count, 0) / Math.max(1, counts.length),
        max: counts.length === 0 ? 0 : Math.max(...counts),
      },
      pollsPerCompetitor: perCompetitor.rows,
      notPolled: total.rows[0]!.total - polled,
      overdueSeconds: oldestPoll === null ? Number.NaN : this.p.endedAt.getTime() / 1000 - oldestPoll,
    };
  }

  private async requests() {
    const stats = (await (await fetch(`${this.p.sourceUrl}/stats`)).json()) as { requests: number; byStatus: Record<string, number> };
    const seconds = (this.p.endedAt.getTime() - this.p.startedAt.getTime()) / 1000;
    return { total: stats.requests, byStatus: stats.byStatus, budget: Math.round(this.p.sourceRate * seconds) };
  }

  private async newSummaries(): Promise<Record<string, number>> {
    const { rows } = await this.d.client.query<{ status: string; count: number }>(
      'SELECT status::text, count(*)::int AS count FROM change_summaries WHERE snapshot_created_at >= $1::timestamp GROUP BY status',
      [this.p.startedAt.toISOString()],
    );
    return Object.fromEntries(rows.map((row) => [row.status, row.count]));
  }

  private async expiredSummariesLeft(): Promise<number> {
    const { rows } = await this.d.client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM change_summaries WHERE snapshot_created_at < $1::timestamp',
      [this.retentionCutoff().toISOString()],
    );
    return rows[0]!.count;
  }

  private async sizes(): Promise<TableSize[]> {
    const sizes: TableSize[] = [];
    for (const name of ['snapshots', 'change_summaries', 'listing_states']) {
      const { rows } = await this.d.client.query<{ rows: string; data: string; indexes: string }>(
        `SELECT coalesce(sum(c.reltuples), 0)::bigint AS rows,
                coalesce(sum(pg_table_size(c.oid)), 0)::bigint AS data,
                coalesce(sum(pg_indexes_size(c.oid)), 0)::bigint AS indexes
         FROM pg_class c
         WHERE c.oid = $1::regclass AND c.relkind = 'r'
            OR c.oid IN (SELECT relid FROM pg_partition_tree($1::regclass) WHERE isleaf)`,
        [name],
      );
      sizes.push({ name, rows: Number(rows[0]!.rows), dataBytes: Number(rows[0]!.data), indexBytes: Number(rows[0]!.indexes) });
    }
    return sizes;
  }

  /** The reads the server makes most, as the repositories write them, each with the bound the design gives it. */
  private async reads(sample: string[]): Promise<TimedRead[]> {
    const end = this.p.endedAt.toISOString();
    const recent = new UtcDaysImpl().before({ time: this.p.endedAt, days: 2 }).toISOString();
    const kept = this.retentionCutoff().toISOString();
    const [id] = sample as [string];
    const newest = (created: string, extra = '') => `
      SELECT newest.id FROM __SOURCE__ CROSS JOIN LATERAL (
        SELECT s.id FROM snapshots s
        WHERE s.competitor_id = anchor.id AND s.deleted_at IS NULL AND s.created_at >= ${created} ${extra}
        ORDER BY s.id DESC LIMIT 1) newest`;
    const everyone = '(SELECT id FROM competitors WHERE deleted_at IS NULL) AS anchor';
    const page = 'unnest($1::text[]) AS anchor(id)';
    const lastPair = await this.d.client.query<{ before: number; after: number }>(
      `SELECT before_state_id AS before, after_state_id AS after FROM change_summaries
       WHERE before_state_id IS NOT NULL AND after_state_id IS NOT NULL ORDER BY id DESC LIMIT 1`,
    );
    const reads: { name: string; sql: string; params: unknown[] }[] = [
      { name: 'Schedule: newest poll of every competitor, recent days', sql: newest('$1::timestamp').replace('__SOURCE__', everyone), params: [recent] },
      { name: 'List: last poll of a page of competitors, retention', sql: newest('$2::timestamp').replace('__SOURCE__', page), params: [sample, kept] },
      { name: 'List: last change of a page of competitors, retention', sql: newest('$2::timestamp', 'AND s.changed').replace('__SOURCE__', page), params: [sample, kept] },
      {
        name: 'Timeline page of one competitor',
        sql: `SELECT * FROM snapshots WHERE competitor_id = $1 AND status = 'POLLED'::"PollStatus" AND deleted_at IS NULL
              AND created_at >= $2::timestamp ORDER BY fetched_at DESC, id DESC LIMIT 100`,
        params: [id, kept],
      },
      {
        name: 'Poll: a done LLM summary of the same pair',
        sql: `SELECT * FROM change_summaries WHERE before_state_id = $1 AND after_state_id = $2 AND status = 'DONE'
              AND source = 'LLM' AND deleted_at IS NULL ORDER BY id LIMIT 1`,
        params: [lastPair.rows[0]!.before, lastPair.rows[0]!.after],
      },
      {
        name: 'Summarizer: take the next pending summaries',
        sql: `SELECT c.id FROM change_summaries c
              JOIN snapshots s ON s.id = c.snapshot_id AND s.created_at = c.snapshot_created_at AND s.deleted_at IS NULL
              JOIN competitors k ON k.id = s.competitor_id AND k.deleted_at IS NULL
              WHERE c.status = 'PENDING' AND c.deleted_at IS NULL AND c.next_attempt_at <= $1::timestamp
              ORDER BY c.snapshot_id LIMIT 10`,
        params: [end],
      },
    ];
    const timed: TimedRead[] = [];
    for (const read of reads) {
      const { rows } = await this.d.client.query<{ 'QUERY PLAN': string }>(`EXPLAIN (ANALYZE, BUFFERS) ${read.sql}`, read.params);
      const plan = rows.map((row) => row['QUERY PLAN']);
      timed.push({ name: read.name, plan, partitionsScanned: this.plans.partitionsScanned(plan), executionMs: this.plans.executionMs(plan) });
    }
    return timed;
  }

  /** The list and the timeline through the API, three calls each. */
  private async apiTimes(sample: string[]): Promise<{ name: string; medianMs: number }[]> {
    const calls = [
      { name: 'GET /competitors', url: `${this.p.apiUrl}/api/competitors` },
      { name: 'GET /competitors/:id/snapshots', url: `${this.p.apiUrl}/api/competitors/${sample[0]}/snapshots` },
    ];
    const times: { name: string; medianMs: number }[] = [];
    for (const call of calls) {
      const durations: number[] = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const started = performance.now();
        const response = await fetch(call.url);
        await response.arrayBuffer();
        if (!response.ok) {
          throw new Error(`GET ${call.url} answered ${response.status}`);
        }
        durations.push(performance.now() - started);
      }
      times.push({ name: call.name, medianMs: durations.sort((a, b) => a - b)[1]! });
    }
    return times;
  }

  private async sampleCompetitors(): Promise<string[]> {
    const { rows } = await this.d.client.query<{ id: string }>(
      'SELECT id FROM competitors WHERE deleted_at IS NULL ORDER BY id LIMIT $1',
      [SAMPLE],
    );
    return rows.map((row) => row.id);
  }

  /** The start of the oldest day kept: polls of earlier days are dropped at the midnight. */
  private retentionCutoff(): Date {
    return new UtcDaysImpl().before({ time: this.p.midnight, days: this.p.retentionDays });
  }
}
