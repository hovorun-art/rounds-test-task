import { startMigratedPostgres } from '@competitor-pulse/test-support';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ListingGenerator } from './generator.js';
import { Seeder } from './seeder.js';

/** About one change an hour, so the six hours seeded hold several versions of each competitor. */
const generator = new ListingGenerator({ changesPerDay: 24 });
const CYCLE_SECONDS = 600;

describe('Seeder on a database migrated with the server migrations', () => {
  let container: StartedPostgreSqlContainer;
  let client: Client;

  beforeAll(async () => {
    container = await startMigratedPostgres();
    client = new Client({ connectionString: container.getConnectionUri() });
    await client.connect();
    await new Seeder(
      { client, generator },
      {
        competitors: 2,
        from: new Date('2026-06-01T00:00:00.000Z'),
        until: new Date('2026-06-01T06:00:00.000Z'),
        cycleSeconds: CYCLE_SECONDS,
      },
    ).run();
  }, 120_000);

  afterAll(async () => {
    await client?.end();
    await container?.stop();
  });

  /** The listed polls of a competitor, oldest first: the second their poll started and the hash of the state it holds. */
  async function listedPolls(competitorId: string): Promise<{ seconds: number; hash: string }[]> {
    const { rows } = await client.query<{ seconds: string; hash: string }>(
      `SELECT floor(extract(epoch FROM s.created_at))::bigint AS seconds, l.hash
       FROM snapshots s JOIN listing_states l ON l.id = s.state_id
       WHERE s.competitor_id = $1 AND s.outcome = 'LISTED'
       ORDER BY s.created_at`,
      [competitorId],
    );
    return rows.map((row) => ({ seconds: Number(row.seconds), hash: row.hash }));
  }

  const generatedHash = (competitorId: string, seconds: number) =>
    generator.hashOf(generator.listing(competitorId, generator.versionAt(competitorId, seconds)));

  it.each(['competitor-00001', 'competitor-00002'])(
    'Every listed poll of %s holds the listing the generator has at its time',
    async (competitorId) => {
      const polls = await listedPolls(competitorId);

      expect(new Set(polls.map((poll) => poll.hash)).size).toBeGreaterThan(2);
      expect(polls.map((poll) => poll.hash)).toEqual(polls.map((poll) => generatedHash(competitorId, poll.seconds)));
    },
  );

  it.each(['competitor-00001', 'competitor-00002'])(
    'Every summary of %s compares the listing of the poll before with the one its poll found',
    async (competitorId) => {
      const { rows } = await client.query<{ seconds: string; before: string; after: string; polled: string }>(
        `SELECT floor(extract(epoch FROM s.created_at))::bigint AS seconds, b.hash AS before, a.hash AS after, p.hash AS polled
         FROM change_summaries c
         JOIN snapshots s ON s.id = c.snapshot_id AND s.created_at = c.snapshot_created_at
         JOIN listing_states b ON b.id = c.before_state_id
         JOIN listing_states a ON a.id = c.after_state_id
         JOIN listing_states p ON p.id = s.state_id
         WHERE s.competitor_id = $1`,
        [competitorId],
      );

      expect(rows.length).toBeGreaterThan(2);
      expect(rows.map((row) => row.after)).toEqual(rows.map((row) => row.polled));
      expect(rows.map((row) => row.before)).toEqual(
        rows.map((row) => generatedHash(competitorId, Number(row.seconds) - CYCLE_SECONDS)),
      );
    },
  );

  it('Every changed poll has a summary with both listings of its pair', async () => {
    const { rows } = await client.query<{ missing: number }>(
      `SELECT count(*)::int AS missing FROM snapshots s
       LEFT JOIN change_summaries c ON c.snapshot_id = s.id AND c.snapshot_created_at = s.created_at
       WHERE s.changed AND (c.id IS NULL OR c.before_state_id IS NULL OR c.after_state_id IS NULL)`,
    );

    expect(rows[0]!.missing).toBe(0);
  });

  it('Every summary is a done LLM summary with no code kinds', async () => {
    const { rows } = await client.query(
      'SELECT DISTINCT source::text, status::text, kinds::text[] AS kinds FROM change_summaries',
    );

    expect(rows).toEqual([{ source: 'LLM', status: 'DONE', kinds: [] }]);
  });

  it('No listing state is marked used before the last poll that found it', async () => {
    const { rows } = await client.query<{ early: number }>(
      `SELECT count(*)::int AS early FROM listing_states l
       WHERE l.used_at < (SELECT max(s.created_at) FROM snapshots s WHERE s.state_id = l.id)`,
    );

    expect(rows[0]!.early).toBe(0);
  });

  it('No listing state is marked used after the first poll that found the next listing', async () => {
    const { rows } = await client.query<{ late: number }>(
      `SELECT count(*)::int AS late FROM listing_states l
       WHERE l.used_at > (
         SELECT min(s.created_at) FROM snapshots s
         WHERE s.competitor_id = l.competitor_id AND s.state_id <> l.id
           AND s.created_at > (SELECT max(f.created_at) FROM snapshots f WHERE f.state_id = l.id))`,
    );

    expect(rows[0]!.late).toBe(0);
  });
});
