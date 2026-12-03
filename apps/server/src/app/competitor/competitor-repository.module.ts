import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { TRACKED_COMPETITOR } from '../../domain/competitor/tracked-competitor.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaCompetitorRepository } from '../../infra/competitor/prisma-competitor-repository.js';
import { TrackedCompetitorImpl } from '../../infra/competitor/tracked-competitor.impl.js';
import { PRISMA_CLIENT } from '../database/database.module.js';

/** The one competitor repository, and the tracked check over it, that the other features share. */
@Module({
  providers: [
    {
      provide: COMPETITOR_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaCompetitorRepository({ prisma }),
    },
    {
      provide: TRACKED_COMPETITOR,
      inject: [COMPETITOR_REPOSITORY],
      useFactory: (competitors: CompetitorRepository) => new TrackedCompetitorImpl({ competitors }),
    },
  ],
  exports: [COMPETITOR_REPOSITORY, TRACKED_COMPETITOR],
})
export class CompetitorRepositoryModule {}
