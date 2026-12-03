import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { startMigratedPostgres } from '@competitor-pulse/test-support';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVER_DIR = new URL('../../../', import.meta.url);
const INDEX = /^CREATE (?:UNIQUE )?INDEX (\w+) .*;$/gm;
const PARTITIONED_TABLE = /^CREATE TABLE (\w+) \(\.\.\.\) PARTITION BY (.+);$/gm;
const SCHEMA_INDEX = /CREATE (?:UNIQUE )?INDEX "(\w+)"|CONSTRAINT "(\w+)" PRIMARY KEY/g;

describe('beyond-schema.sql', () => {
  let container: StartedPostgreSqlContainer;
  let beyondSchema: string;

  const sql = async (query: string): Promise<string[]> => {
    const result = await container.exec(['psql', '-U', container.getUsername(), '-d', container.getDatabase(), '-At', '-c', query]);
    expect(result.exitCode, result.output).toBe(0);
    return result.output.trim().split('\n');
  };

  /** The indexes beyond-schema.sql writes, by name. */
  const listedIndexes = () =>
    [...beyondSchema.matchAll(INDEX)].map((match) => ({ name: match[1]!, statement: match[0] })).sort((a, b) => a.name.localeCompare(b.name));

  /** The indexes `prisma migrate diff` makes from schema.prisma alone, primary keys included. */
  const schemaIndexes = async (): Promise<string[]> => {
    const { stdout } = await promisify(execFile)(
      'npx',
      ['prisma', 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'],
      { cwd: SERVER_DIR },
    );
    return [...stdout.matchAll(SCHEMA_INDEX)].map((match) => match[1] ?? match[2]!);
  };

  beforeAll(async () => {
    container = await startMigratedPostgres();
    beyondSchema = await readFile(new URL('prisma/beyond-schema.sql', SERVER_DIR), 'utf8');
  });

  afterAll(async () => {
    await container.stop();
  });

  it('lists every index of the migrated database that schema.prisma does not make', async () => {
    const listed = listedIndexes().map((index) => index.name);

    const indexes = await sql(`
      SELECT i.indexname FROM pg_indexes i JOIN pg_class t ON t.relname = i.tablename
      WHERE i.schemaname = 'public' AND NOT t.relispartition AND i.tablename <> '_prisma_migrations'`);

    expect(indexes.sort()).toEqual([...(await schemaIndexes()), ...listed].sort());
  });

  it('holds each index as beyond-schema.sql writes it', async () => {
    const listed = listedIndexes();

    const held = await sql(`
      SELECT pg_get_indexdef(c.oid) || ';' FROM pg_class c
      WHERE c.relname IN (${listed.map((index) => `'${index.name}'`).join(', ')})
      ORDER BY c.relname`);

    expect(held).toEqual(listed.map((index) => index.statement));
  });

  it('partitions each table as beyond-schema.sql writes it', async () => {
    const written = [...beyondSchema.matchAll(PARTITIONED_TABLE)].map((match) => `${match[1]}|${match[2]}`);

    const held = await sql(`
      SELECT c.relname || '|' || pg_get_partkeydef(c.oid) FROM pg_partitioned_table p JOIN pg_class c ON c.oid = p.partrelid
      ORDER BY c.relname`);

    expect(held).toEqual(written);
  });
});
