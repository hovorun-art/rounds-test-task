import 'reflect-metadata';
import { Global, type INestApplicationContext, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { SERVER_CONFIG } from '../server.config.js';
import { DatabaseModule, PRISMA_CLIENT } from './database.module.js';

describe('DatabaseModule', () => {
  let database: MigratedDatabase;
  let context: INestApplicationContext;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    @Global()
    @Module({
      providers: [{ provide: SERVER_CONFIG, useValue: { DATABASE_URL: database.url } }],
      exports: [SERVER_CONFIG],
    })
    class ConfigModule {}
    @Module({ imports: [ConfigModule, DatabaseModule] })
    class ConfiguredDatabaseModule {}
    context = await NestFactory.createApplicationContext(ConfiguredDatabaseModule, { logger: false, abortOnError: false });
  });

  afterAll(async () => {
    await context.close();
    await database.stop();
  });

  it('reads without JIT: compiling a plan over every day partition took seconds', async () => {
    const prisma = context.get<PrismaClient>(PRISMA_CLIENT, { strict: false });

    const [setting] = await prisma.$queryRaw<{ jit: string }[]>`SHOW jit`;

    expect(setting!.jit).toBe('off');
  });
});
