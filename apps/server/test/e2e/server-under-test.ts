import 'reflect-metadata';
import { ErrorBodySchema, HealthResponseSchema } from '@competitor-pulse/contracts';
import { NestServiceBootstrap, PinoLogger, ZodConfigLoader } from '@competitor-pulse/service-kit';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { expect } from 'vitest';
import { AppModule } from '../../src/app/app.module.js';
import { ServerConfigSchema } from '../../src/app/server.config.js';
import { PrismaCliMigrator } from '../../src/infra/database/prisma-cli-migrator.js';

export class ServerUnderTest {
  private constructor(
    private readonly app: INestApplication,
    private readonly baseUrl: string,
    private readonly database: StartedPostgreSqlContainer,
  ) {}

  /**
   * Starts a fresh PostgreSQL, migrates it with the app's migrations and starts the server the way main.ts does,
   * with a listing source and an LLM that nobody listens on.
   */
  static async start(): Promise<ServerUnderTest> {
    const database = await new PostgreSqlContainer('postgres:18-alpine').start();
    const config = new ZodConfigLoader({
      env: {
        DATABASE_URL: database.getConnectionUri(),
        LISTING_SOURCE_BASE_URL: 'http://127.0.0.1:1',
        LLM_BASE_URL: 'http://127.0.0.1:1',
        LLM_API_KEY: 'test-key',
        LLM_MODEL: 'test-model',
      },
    }).load({ schema: ServerConfigSchema });
    await new PrismaCliMigrator({ databaseUrl: config.DATABASE_URL }).migrate();

    const app = await new NestServiceBootstrap().create({
      module: AppModule.register({ config }),
      logger: new PinoLogger({ level: 'silent' }),
    });
    await app.listen(0, '127.0.0.1');
    return new ServerUnderTest(app, await app.getUrl(), database);
  }

  async stop(): Promise<void> {
    await this.app.close();
    await this.database.stop();
  }

  /** Empties every table the migrations made, so each test starts from an empty database. */
  async emptyDatabase(): Promise<void> {
    await this.database.exec([
      'psql',
      '-U',
      this.database.getUsername(),
      '-d',
      this.database.getDatabase(),
      '-c',
      `DO $$ DECLARE t text; BEGIN
         FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
         LOOP EXECUTE format('TRUNCATE %I CASCADE', t); END LOOP;
       END $$;`,
    ]);
  }

  get(path: string): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`);
  }

  post(path: string, body: unknown): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  delete(path: string): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`, { method: 'DELETE' });
  }

  async expectHealthOk(response: Response): Promise<void> {
    expect(response.status).toBe(200);
    expect(HealthResponseSchema.parse(await response.json())).toEqual({ status: 'ok' });
  }

  async expectErrorBody(response: Response, status: number, code: string): Promise<void> {
    expect(response.status).toBe(status);
    expect(ErrorBodySchema.parse(await response.json()).code).toBe(code);
  }
}
