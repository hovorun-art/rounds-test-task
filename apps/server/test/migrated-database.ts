import { POSTGRES_IMAGE } from '@competitor-pulse/test-support';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaCliMigrator } from '../src/infra/database/prisma-cli-migrator.js';

/** A fresh PostgreSQL migrated with the app's own migrations, for the integration and e2e tests. */
export class MigratedDatabase {
  private constructor(private readonly container: StartedPostgreSqlContainer) {}

  static async start(): Promise<MigratedDatabase> {
    const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await new PrismaCliMigrator({ databaseUrl: container.getConnectionUri() }).migrate();
    return new MigratedDatabase(container);
  }

  get url(): string {
    return this.container.getConnectionUri();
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
