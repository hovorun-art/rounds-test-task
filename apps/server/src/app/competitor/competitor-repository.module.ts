import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY } from '../../domain/competitor/competitor-repository.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaCompetitorRepository } from '../../infra/competitor/prisma-competitor-repository.js';
import { PRISMA_CLIENT } from '../database/database.module.js';

/** The one competitor repository that the competitor, snapshot and polling features share. */
@Module({
  providers: [
    {
      provide: COMPETITOR_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaCompetitorRepository({ prisma }),
    },
  ],
  exports: [COMPETITOR_REPOSITORY],
})
export class CompetitorRepositoryModule {}
