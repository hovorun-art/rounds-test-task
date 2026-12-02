import { Module } from '@nestjs/common';
import { CHANGE_CLASSIFIER } from '../../domain/summary/change-classifier.js';
import { CHANGE_SUMMARY_REPOSITORY } from '../../domain/summary/change-summary-repository.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { ChangeClassifierImpl } from '../../infra/summary/change-classifier.impl.js';
import { PrismaChangeSummaryRepository } from '../../infra/summary/prisma-change-summary-repository.js';
import { PRISMA_CLIENT } from '../database/database.module.js';

/** The one change summary repository and classifier that the polling, snapshot and summary features share. */
@Module({
  providers: [
    {
      provide: CHANGE_SUMMARY_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaChangeSummaryRepository({ prisma }),
    },
    { provide: CHANGE_CLASSIFIER, useFactory: () => new ChangeClassifierImpl() },
  ],
  exports: [CHANGE_SUMMARY_REPOSITORY, CHANGE_CLASSIFIER],
})
export class ChangeSummaryRepositoryModule {}
