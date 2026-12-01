import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { MigrateMigratorResponse, Migrator } from '../../domain/database/migrator.js';

export interface PrismaCliMigratorParams {
  databaseUrl: string;
}

/** Runs `prisma migrate deploy` of the server workspace against the configured database. */
export class PrismaCliMigrator implements Migrator {
  constructor(private readonly p: PrismaCliMigratorParams) {}

  async migrate(): Promise<MigrateMigratorResponse> {
    await promisify(execFile)('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: resolve(import.meta.dirname, '../../..'),
      env: { ...process.env, DATABASE_URL: this.p.databaseUrl },
    });
  }
}
