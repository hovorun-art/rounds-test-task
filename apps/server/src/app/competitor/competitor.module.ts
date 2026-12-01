import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY } from '../../domain/competitor/competitor-repository.js';
import { COMPETITOR_SERVICE } from '../../domain/competitor/competitor-service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { CompetitorServiceImpl } from '../../infra/competitor/competitor-service.impl.js';
import { PrismaCompetitorRepository } from '../../infra/competitor/prisma-competitor-repository.js';
import { PRISMA_CLIENT } from '../database/database.module.js';
import { CompetitorController } from './competitor.controller.js';

@Module({
  controllers: [CompetitorController],
  providers: [
    {
      provide: COMPETITOR_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaCompetitorRepository({ prisma }),
    },
    {
      provide: COMPETITOR_SERVICE,
      inject: [COMPETITOR_REPOSITORY],
      useFactory: (competitors: PrismaCompetitorRepository) => new CompetitorServiceImpl({ competitors }),
    },
  ],
})
export class CompetitorModule {}
