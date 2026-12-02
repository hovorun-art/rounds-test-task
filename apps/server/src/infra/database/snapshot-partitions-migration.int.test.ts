import { readdir, readFile } from 'node:fs/promises';
import { POSTGRES_IMAGE } from '@competitor-pulse/test-support';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = new URL('../../../prisma/migrations/', import.meta.url);
const PARTITIONS_MIGRATION = '20261202120000_snapshot_partitions';

describe('the snapshot_partitions migration', () => {
  let container: StartedPostgreSqlContainer;

  const sql = async (statements: string): Promise<string> => {
    const result = await container.exec([
      'psql',
      '-U',
      container.getUsername(),
      '-d',
      container.getDatabase(),
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-c',
      statements,
    ]);
    expect(result.exitCode, result.output).toBe(0);
    return result.output.trim();
  };

  const applyMigration = async (name: string) => sql(await readFile(new URL(`${name}/migration.sql`, MIGRATIONS), 'utf8'));

  beforeAll(async () => {
    container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d+_/.test(name) && name < PARTITIONS_MIGRATION).sort();
    for (const name of earlier) await applyMigration(name);
    await sql(`
      INSERT INTO competitors (id, updated_at) VALUES ('acme-crm', now());
      INSERT INTO listing_states (id, competitor_id, hash, raw, updated_at) VALUES (1, 'acme-crm', 'h1', '{}', now());
      INSERT INTO snapshots (competitor_id, status, outcome, failure, state_id, fetched_at, changed, created_at, updated_at, deleted_at) VALUES
        ('acme-crm', 'POLLED', 'LISTED', NULL, 1, '2026-11-20 10:00:05', true, '2026-11-20 10:00:00', now(), NULL),
        ('acme-crm', 'POLLED', 'FAILED', 'TIMEOUT', NULL, '2026-11-20 10:15:03', false, '2026-11-20 10:15:00', now(), NULL),
        ('acme-crm', 'POLLED', 'NOT_LISTED', NULL, NULL, '2026-12-01 09:00:07', true, '2026-12-01 09:00:00', now(), now()),
        ('acme-crm', 'POLLING', NULL, NULL, NULL, NULL, NULL, now(), now(), NULL);
      INSERT INTO change_summaries (snapshot_id, status, updated_at) VALUES (3, 'DONE', now());
    `);
    await applyMigration(PARTITIONS_MIGRATION);
  });

  afterAll(async () => {
    await container.stop();
  });

  it('No row is lost: every poll keeps its id, its start, its answer and its flags', async () => {
    expect(
      await sql(
        'SELECT id, competitor_id, status, outcome, failure, state_id, fetched_at, changed, created_at, deleted_at IS NOT NULL FROM snapshots WHERE id <= 3 ORDER BY id',
      ),
    ).toBe(
      [
        '1|acme-crm|POLLED|LISTED||1|2026-11-20 10:00:05|t|2026-11-20 10:00:00|f',
        '2|acme-crm|POLLED|FAILED|TIMEOUT||2026-11-20 10:15:03|f|2026-11-20 10:15:00|f',
        '3|acme-crm|POLLED|NOT_LISTED|||2026-12-01 09:00:07|t|2026-12-01 09:00:00|t',
      ].join('\n'),
    );
  });

  it('keeps a poll started today in the partition of today', async () => {
    const today = await sql("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY_MM_DD')");

    expect(await sql('SELECT tableoid::regclass::text FROM snapshots WHERE id = 4')).toBe(`snapshots_${today}`);
  });

  it('makes a partition for every day with polls and for exactly today and the 7 days after it', async () => {
    const names = (await sql("SELECT inhrelid::regclass::text FROM pg_inherits WHERE inhparent = 'snapshots'::regclass")).split('\n');

    expect(names).toEqual(expect.arrayContaining(['snapshots_2026_11_20', 'snapshots_2026_12_01']));
    const ahead = await sql(
      "SELECT count(*) FROM pg_inherits WHERE inhparent = 'snapshots'::regclass AND inhrelid::regclass::text >= 'snapshots_' || to_char(now() AT TIME ZONE 'UTC', 'YYYY_MM_DD')",
    );
    expect(Number(ahead)).toBe(8);
  });

  it('continues the sequence of ids and puts a new poll in the partition of its day', async () => {
    const today = await sql("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')");

    const row = await sql(
      `BEGIN; INSERT INTO snapshots (competitor_id, status, created_at, updated_at) VALUES ('acme-crm', 'POLLING', '${today} 12:00:00', now()) RETURNING id, tableoid::regclass::text; ROLLBACK;`,
    );

    expect(row).toContain(`5|snapshots_${today.replaceAll('-', '_')}`);
  });

  it('copies the start into the summary', async () => {
    expect(await sql('SELECT snapshot_id, snapshot_created_at FROM change_summaries')).toBe('3|2026-12-01 09:00:00');
  });

  it('refuses a summary pointing at another start', async () => {
    const insert = sql(
      "INSERT INTO change_summaries (snapshot_id, snapshot_created_at, status, updated_at) VALUES (3, '2026-12-01 09:00:01', 'DONE', now())",
    );

    await expect(insert).rejects.toThrow(/change_summaries_snapshot_id_snapshot_created_at_fkey/);
  });

  it('keys a poll by its id and its start', async () => {
    expect(
      await sql("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'snapshots'::regclass AND contype = 'p'"),
    ).toBe('PRIMARY KEY (id, created_at)');
  });
});
