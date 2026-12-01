import 'reflect-metadata';
import { ErrorBodySchema, HealthResponseSchema } from '@competitor-pulse/contracts';
import { NestServiceBootstrap, PinoLogger, ZodConfigLoader } from '@competitor-pulse/service-kit';
import type { INestApplication } from '@nestjs/common';
import { expect } from 'vitest';
import { AppModule } from '../../src/app/app.module.js';
import { ServerConfigSchema } from '../../src/app/server.config.js';
import { MigratedDatabase } from '../migrated-database.js';

export class ServerUnderTest {
  private constructor(
    private readonly app: INestApplication,
    private readonly baseUrl: string,
    private readonly database: MigratedDatabase,
  ) {}

  /**
   * Starts a fresh PostgreSQL, migrates it with the app's migrations and starts the server the way main.ts does,
   * with a listing source and an LLM that nobody listens on.
   */
  static async start(): Promise<ServerUnderTest> {
    const database = await MigratedDatabase.start();
    const config = new ZodConfigLoader({
      env: {
        DATABASE_URL: database.url,
        LISTING_SOURCE_BASE_URL: 'http://127.0.0.1:1',
        LLM_BASE_URL: 'http://127.0.0.1:1',
        LLM_API_KEY: 'test-key',
        LLM_MODEL: 'test-model',
      },
    }).load({ schema: ServerConfigSchema });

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
  emptyDatabase(): Promise<void> {
    return this.database.empty();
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
