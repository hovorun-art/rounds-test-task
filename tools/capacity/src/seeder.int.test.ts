import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { POSTGRES_IMAGE } from '@competitor-pulse/test-support';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ListingGenerator } from './generator.js';
import { Seeder } from './seeder.js';

const SERVER_DIR = resolve(import.meta.dirname, '../../../apps/server');
/** About one change an hour, so the six hours seeded hold several versions of each competitor. */
const generator = new ListingGenerator({ changesPerDay: 24 });

describe('Seeder on a database migrated with the server migrations', () => {
  let container: StartedPostgreSqlContainer;
  let client: Client;

  beforeAll(async () => {
    container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await promisify(execFile)('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: SERVER_DIR,
      env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
    });
    client = new Client({ connectionString: container.getConnectionUri() });
    await client.connect();
    await new Seeder(
      { client, generator },
      {
        competitors: 2,
        from: new Date('2026-06-01T00:00:00.000Z'),
        until: new Date('2026-06-01T06:00:00.000Z'),
        cycleSeconds: 600,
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
});
