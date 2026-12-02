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
      INSERT INTO snapshots (competitor_id, status, changed, created_at, updated_at, deleted_at) VALUES
        ('acme-crm', 'POLLED', true, '2026-11-20 10:00:00', now(), NULL),
        ('acme-crm', 'POLLED', false, '2026-11-20 10:15:00', now(), NULL),
        ('acme-crm', 'POLLED', true, '2026-12-01 09:00:00', now(), now());
      INSERT INTO change_summaries (snapshot_id, status, updated_at) VALUES (3, 'DONE', now());
    `);
    await applyMigration(PARTITIONS_MIGRATION);
  });

  afterAll(async () => {
    await container.stop();
  });

  it('No row is lost: every poll keeps its id, its start and its flags', async () => {
    expect(await sql("SELECT id, competitor_id, status, changed, created_at, deleted_at IS NOT NULL FROM snapshots ORDER BY id")).toBe(
      [
        '1|acme-crm|POLLED|t|2026-11-20 10:00:00|f',
        '2|acme-crm|POLLED|f|2026-11-20 10:15:00|f',
        '3|acme-crm|POLLED|t|2026-12-01 09:00:00|t',
      ].join('\n'),
    );
  });

  it('makes a partition for every day with polls and for today and the 7 days after it', async () => {
    const names = (await sql("SELECT inhrelid::regclass::text FROM pg_inherits WHERE inhparent = 'snapshots'::regclass")).split('\n');

    expect(names).toEqual(expect.arrayContaining(['snapshots_2026_11_20', 'snapshots_2026_12_01']));
    const ahead = await sql(
      "SELECT count(*) FROM pg_inherits WHERE inhparent = 'snapshots'::regclass AND inhrelid::regclass::text >= 'snapshots_' || to_char(now() AT TIME ZONE 'UTC', 'YYYY_MM_DD')",
    );
    expect(Number(ahead)).toBeGreaterThanOrEqual(8);
  });

  it('continues the sequence of ids and puts a new poll in the partition of its day', async () => {
    const today = await sql("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')");

    const row = await sql(
      `INSERT INTO snapshots (competitor_id, status, created_at, updated_at) VALUES ('acme-crm', 'POLLING', '${today} 12:00:00', now()) RETURNING id, tableoid::regclass::text`,
    );

    expect(row.split('\n')[0]).toBe(`4|snapshots_${today.replaceAll('-', '_')}`);
  });

  it('copies the start of each poll into its summary and keeps the summary tied to the poll', async () => {
    expect(await sql('SELECT snapshot_id, snapshot_created_at FROM change_summaries')).toBe('3|2026-12-01 09:00:00');
    await expect(
      sql("INSERT INTO change_summaries (snapshot_id, snapshot_created_at, status, updated_at) VALUES (3, '2026-12-01 09:00:01', 'DONE', now())"),
    ).rejects.toThrow();
  });

  it('keys a poll by its id and its start', async () => {
    expect(
      await sql(
        "SELECT string_agg(a.attname, ',' ORDER BY k.ord) FROM pg_index i, unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum WHERE i.indrelid = 'snapshots'::regclass AND i.indisprimary",
      ),
    ).toBe('id,created_at');
  });
});
