import { DAY_MS } from '@competitor-pulse/kernel';
import type { Client } from 'pg';
import type { ListingGenerator } from './generator.js';

export interface SeederDeps {
  /** One connection for the whole seed: the competitor parameters live in a temporary table of its session. */
  client: Client;
  generator: ListingGenerator;
}

export interface SeederParams {
  competitors: number;
  /** A UTC midnight: the first day of polls. */
  from: Date;
  /** The polls stop here (exclusive), which is the clock the server starts at. */
  until: Date;
  /** Seconds between two polls of one competitor. */
  cycleSeconds: number;
}

export interface SeedResult {
  competitors: number;
  states: number;
  polls: number;
  summaries: number;
}

const BATCH = 5000;
const POLL_DURATION_MS = 300;

/**
 * Fills an empty database with the history a running system would have: competitors, each generated listing once,
 * polls from `from` to `until` in one partition per UTC day with ids from the polls' sequence, and a done LLM summary
 * of the pair (the poll before's listing, the poll's) per changed poll. Polls are written by SQL from the same version
 * rule the generator has, one day at a time.
 */
export class Seeder {
  constructor(
    private readonly d: SeederDeps,
    private readonly p: SeederParams,
  ) {}

  async run(): Promise<SeedResult> {
    await this.refuseUsedDatabase();
    await this.d.client.query("SET TIME ZONE 'UTC'");
    const ids = Array.from({ length: this.p.competitors }, (_, index) => this.d.generator.idOf(index));
    await this.insertCompetitors(ids);
    const states = await this.insertStates(ids);
    let polls = 0;
    let summaries = 0;
    for (let dayStart = this.p.from.getTime(); dayStart < this.p.until.getTime(); dayStart += DAY_MS) {
      const day = await this.insertDay(dayStart);
      polls += day.polls;
      summaries += day.summaries;
      console.log(`  seeded ${new Date(dayStart).toISOString().slice(0, 10)}: ${day.polls} polls`);
    }
    for (const table of ['competitors', 'listing_states', 'snapshots', 'change_summaries']) {
      await this.d.client.query(`ANALYZE ${table}`);
    }
    return { competitors: ids.length, states, polls, summaries };
  }

  private async refuseUsedDatabase(): Promise<void> {
    const { rows } = await this.d.client.query<{ used: boolean }>('SELECT EXISTS (SELECT 1 FROM competitors) AS used');
    if (rows[0]!.used) {
      throw new Error('The database has competitor rows (removed ones count): reset it, the seed needs an empty one');
    }
  }

  private async insertCompetitors(ids: string[]): Promise<void> {
    for (let from = 0; from < ids.length; from += BATCH) {
      await this.d.client.query(
        `INSERT INTO competitors (id, created_at, updated_at)
         SELECT id, $2::timestamp, $2::timestamp FROM unnest($1::text[]) AS id`,
        [ids.slice(from, from + BATCH), this.p.from.toISOString()],
      );
    }
  }

  /** Every version each competitor has from just before the first poll to the last; returns the states written. */
  private async insertStates(ids: string[]): Promise<number> {
    const { generator } = this.d;
    const fromSeconds = Math.floor(this.p.from.getTime() / 1000) - this.p.cycleSeconds;
    const untilSeconds = Math.floor(this.p.until.getTime() / 1000);
    const params: { id: string; period: number; phase: number; firstVersion: number; firstStateId: number }[] = [];
    let batch: unknown[][] = [];
    let nextStateId = 1;
    const flush = async () => {
      await this.insertStateBatch(batch);
      batch = [];
    };
    for (const id of ids) {
      const firstVersion = generator.versionAt(id, fromSeconds);
      const lastVersion = generator.versionAt(id, untilSeconds);
      params.push({ id, ...generator.timing(id), firstVersion, firstStateId: nextStateId });
      for (let version = firstVersion; version <= lastVersion; version += 1) {
        const listing = generator.listing(id, version);
        const startedAt = Math.max(generator.startOf(id, version) * 1000, this.p.from.getTime());
        const priceText = `${listing.price.currency} ${listing.price.amount} per month`;
        const raw = JSON.stringify({ id, ...listing, price: priceText });
        const usedAt = Math.min(generator.startOf(id, version + 1) * 1000, this.p.until.getTime());
        batch.push([
          nextStateId,
          id,
          generator.hashOf(listing),
          listing,
          priceText,
          raw,
          new Date(startedAt).toISOString(),
          new Date(usedAt).toISOString(),
        ]);
        nextStateId += 1;
        if (batch.length === BATCH) {
          await flush();
        }
      }
    }
    await flush();
    await this.d.client.query(`SELECT setval('listing_states_id_seq', $1)`, [nextStateId - 1]);
    await this.createParamsTable(params);
    return nextStateId - 1;
  }

  private async insertStateBatch(rows: unknown[][]): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    const column = (index: number) => rows.map((row) => row[index]);
    const listings = column(3) as ReturnType<ListingGenerator['listing']>[];
    await this.d.client.query(
      `INSERT INTO listing_states (id, competitor_id, hash, title, tagline, description, price_text, price_amount,
         price_currency, price_period, raw, created_at, updated_at, used_at)
       SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::numeric[],
         $9::text[], $10::"PricePeriod"[], $11::jsonb[], $12::timestamp[], $12::timestamp[], $13::timestamp[])`,
      [
        column(0),
        column(1),
        column(2),
        listings.map((listing) => listing.title),
        listings.map((listing) => listing.tagline),
        listings.map((listing) => listing.description),
        column(4),
        listings.map((listing) => listing.price.amount),
        listings.map((listing) => listing.price.currency),
        listings.map((listing) => listing.price.period),
        column(5),
        column(6),
        column(7),
      ],
    );
  }

  private async createParamsTable(
    params: { id: string; period: number; phase: number; firstVersion: number; firstStateId: number }[],
  ): Promise<void> {
    await this.d.client.query(
      `CREATE TEMP TABLE seed_competitors (idx int, id text, period bigint, phase bigint, first_version bigint, first_state_id int)`,
    );
    for (let from = 0; from < params.length; from += BATCH) {
      const rows = params.slice(from, from + BATCH);
      await this.d.client.query(
        `INSERT INTO seed_competitors
         SELECT * FROM unnest($1::int[], $2::text[], $3::bigint[], $4::bigint[], $5::bigint[], $6::int[])`,
        [
          rows.map((_, index) => from + index),
          rows.map((row) => row.id),
          rows.map((row) => row.period),
          rows.map((row) => row.phase),
          rows.map((row) => row.firstVersion),
          rows.map((row) => row.firstStateId),
        ],
      );
    }
  }

  /** One day: its partition, its polls and the summaries of its changed polls, in one transaction. */
  private async insertDay(dayStart: number): Promise<{ polls: number; summaries: number }> {
    const { client } = this.d;
    const dayEnd = dayStart + DAY_MS;
    const first = new Date(dayStart).toISOString();
    const last = new Date(dayEnd).toISOString();
    const stop = new Date(Math.min(dayEnd, this.p.until.getTime())).toISOString();
    const cycleMs = this.p.cycleSeconds * 1000;
    const slotMs = Math.floor(cycleMs / this.p.competitors);
    const cycles = Math.floor(DAY_MS / cycleMs);
    const name = `snapshots_${first.slice(0, 10).replaceAll('-', '_')}`;
    await client.query('BEGIN');
    try {
      await client.query(
        `CREATE TABLE IF NOT EXISTS "${name}" PARTITION OF snapshots FOR VALUES FROM ('${first}') TO ('${last}')`,
      );
      const { rows } = await client.query<{ last: string }>(
        'SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END AS last FROM snapshots_id_seq',
      );
      const lastId = Number(rows[0]!.last);
      const polls = await client.query(
        `INSERT INTO snapshots (id, competitor_id, status, fetched_at, outcome, failure, state_id, changed, created_at, updated_at)
         SELECT $7::bigint + row_number() OVER (ORDER BY q.ts, q.idx),
                q.id, 'POLLED'::"PollStatus", q.ts + interval '${POLL_DURATION_MS} milliseconds',
                CASE WHEN q.failed THEN 'FAILED' ELSE 'LISTED' END::"PollOutcome",
                CASE WHEN q.failed THEN 'ERROR_STATUS'::"FailureReason" END,
                CASE WHEN NOT q.failed THEN (q.first_state_id + (q.version - q.first_version))::int END,
                CASE WHEN NOT q.failed THEN q.version <> q.previous_version END,
                q.ts, q.ts + interval '${POLL_DURATION_MS} milliseconds'
         FROM (
           SELECT t.*, (t.sec + t.phase) / t.period AS version,
                  (t.sec - $6::bigint + t.phase) / t.period AS previous_version,
                  (t.n * 31 + t.idx) % 33 = 0 AS failed
           FROM (
             SELECT s.*, floor(extract(epoch FROM s.ts))::bigint AS sec
             FROM (
               SELECT c.*, j.n,
                      $1::timestamp + ((j.n::bigint * $3::bigint + c.idx * $4::bigint)::double precision / 1000) * interval '1 second' AS ts
               FROM seed_competitors c CROSS JOIN generate_series(0, $5::int - 1) AS j(n)
             ) s
           ) t
         ) q
         WHERE q.ts < $2::timestamp`,
        [first, stop, cycleMs, slotMs, cycles, this.p.cycleSeconds, lastId],
      );
      const summaries = await client.query(
        `INSERT INTO change_summaries (snapshot_id, snapshot_created_at, before_state_id, after_state_id, source, status, text,
           attempts, next_attempt_at, created_at, updated_at)
         SELECT s.id, s.created_at,
                (c.first_state_id + ((floor(extract(epoch FROM s.created_at))::bigint - $3::bigint + c.phase) / c.period
                  - c.first_version))::int,
                s.state_id, 'LLM'::"SummarySource", 'DONE'::"SummaryStatus", 'The listing changed.', 1,
                s.created_at, s.created_at, s.created_at
         FROM snapshots s JOIN seed_competitors c ON c.id = s.competitor_id
         WHERE s.created_at >= $1::timestamp AND s.created_at < $2::timestamp AND s.changed`,
        [first, last, this.p.cycleSeconds],
      );
      await client.query(`SELECT setval('snapshots_id_seq', $1)`, [lastId + (polls.rowCount ?? 0)]);
      await client.query('COMMIT');
      return { polls: polls.rowCount ?? 0, summaries: summaries.rowCount ?? 0 };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
}
