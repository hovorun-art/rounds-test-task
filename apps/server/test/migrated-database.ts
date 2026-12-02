import { startMigratedPostgres } from '@competitor-pulse/test-support';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

/** A fresh PostgreSQL migrated with the app's own migrations, for the integration and e2e tests. */
export class MigratedDatabase {
  private constructor(private readonly container: StartedPostgreSqlContainer) {}

  static async start(): Promise<MigratedDatabase> {
    return new MigratedDatabase(await startMigratedPostgres());
  }

  get url(): string {
    return this.container.getConnectionUri();
  }

  /**
   * Makes the day partitions of `snapshots` for the given UTC days (`YYYY-MM-DD`) that are not there yet: the
   * migration makes only today and the days after it, and a poll of another day has no partition to land in.
   */
  async addDays(days: string[]): Promise<void> {
    const partitions = days.map((day) => {
      const next = new Date(Date.parse(day) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return `CREATE TABLE IF NOT EXISTS snapshots_${day.replaceAll('-', '_')} PARTITION OF snapshots FOR VALUES FROM ('${day}') TO ('${next}');`;
    });
    const result = await this.container.exec([
      'psql',
      '-U',
      this.container.getUsername(),
      '-d',
      this.container.getDatabase(),
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      partitions.join(' '),
    ]);
    if (result.exitCode !== 0) {
      throw new Error(result.output);
    }
  }

  /** Empties every table the migrations made, so each test starts from an empty database. */
  async empty(): Promise<void> {
    await this.container.exec([
      'psql',
      '-U',
      this.container.getUsername(),
      '-d',
      this.container.getDatabase(),
      '-c',
      `DO $$ DECLARE t text; BEGIN
         FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
         LOOP EXECUTE format('TRUNCATE %I CASCADE', t); END LOOP;
       END $$;`,
    ]);
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }
}
