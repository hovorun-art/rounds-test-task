import { readdir, readFile } from 'node:fs/promises';
import { POSTGRES_IMAGE } from '@competitor-pulse/test-support';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = new URL('../../../prisma/migrations/', import.meta.url);
const SUMMARIES_MIGRATION = '20261202100000_change_summaries';

describe('the change_summaries migration', () => {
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
  });

  afterAll(async () => {
    await container.stop();
  });

  it('gives each changed snapshot that is not deleted a pending row with no source', async () => {
    const earlier = (await readdir(MIGRATIONS)).filter((name) => /^\d+_/.test(name) && name < SUMMARIES_MIGRATION).sort();
    for (const name of earlier) await applyMigration(name);
    await sql(`
      INSERT INTO competitors (id, updated_at) VALUES ('acme-crm', now());
      INSERT INTO snapshots (id, competitor_id, status, changed, updated_at, deleted_at) VALUES
        (1, 'acme-crm', 'POLLED', true, now(), NULL),
        (2, 'acme-crm', 'POLLED', false, now(), NULL),
        (3, 'acme-crm', 'POLLED', true, now(), now());
    `);

    await applyMigration(SUMMARIES_MIGRATION);

    expect(await sql('SELECT snapshot_id, status, source IS NULL, attempts FROM change_summaries')).toBe('1|PENDING|t|0');
  });
});
