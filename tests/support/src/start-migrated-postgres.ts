import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { POSTGRES_IMAGE } from './images.js';

const SERVER_DIR = resolve(import.meta.dirname, '../../../apps/server');

/** Starts a fresh PostgreSQL and migrates it with the server's own migrations. */
export async function startMigratedPostgres(): Promise<StartedPostgreSqlContainer> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  await promisify(execFile)('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: SERVER_DIR,
    env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
  });
  return container;
}
