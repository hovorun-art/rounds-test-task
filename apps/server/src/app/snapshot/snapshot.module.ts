import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { LISTING_STATE_REPOSITORY, type ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { SNAPSHOT_SERVICE } from '../../domain/snapshot/snapshot-service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaListingStateRepository } from '../../infra/snapshot/prisma-listing-state-repository.js';
import { PrismaSnapshotRepository } from '../../infra/snapshot/prisma-snapshot-repository.js';
import { SnapshotServiceImpl } from '../../infra/snapshot/snapshot-service.impl.js';
import { CHANGE_HISTORY, type ChangeHistory } from '../../domain/summary/change-history.js';
import { ChangeHistoryImpl } from '../../infra/summary/change-history.impl.js';
import { CHANGE_CLASSIFIER, type ChangeClassifier } from '../../domain/summary/change-classifier.js';
import {
  CHANGE_SUMMARY_REPOSITORY,
  type ChangeSummaryRepository,
} from '../../domain/summary/change-summary-repository.js';
import { CompetitorRepositoryModule } from '../competitor/competitor-repository.module.js';
import { PRISMA_CLIENT } from '../database/database.module.js';
import { ChangeSummaryRepositoryModule } from '../summary/change-summary-repository.module.js';
import { SnapshotController } from './snapshot.controller.js';

@Module({
  imports: [CompetitorRepositoryModule, ChangeSummaryRepositoryModule],
  controllers: [SnapshotController],
  providers: [
    {
      provide: SNAPSHOT_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaSnapshotRepository({ prisma }),
    },
    {
      provide: LISTING_STATE_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaListingStateRepository({ prisma }),
    },
    {
      provide: CHANGE_HISTORY,
      inject: [SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY],
      useFactory: (snapshots: SnapshotRepository, states: ListingStateRepository) =>
        new ChangeHistoryImpl({ snapshots, states }),
    },
    {
      provide: SNAPSHOT_SERVICE,
      inject: [
        COMPETITOR_REPOSITORY,
        SNAPSHOT_REPOSITORY,
        LISTING_STATE_REPOSITORY,
        CHANGE_SUMMARY_REPOSITORY,
        CHANGE_CLASSIFIER,
        CHANGE_HISTORY,
      ],
      useFactory: (
        competitors: CompetitorRepository,
        snapshots: SnapshotRepository,
        states: ListingStateRepository,
        summaries: ChangeSummaryRepository,
        classifier: ChangeClassifier,
        history: ChangeHistory,
      ) => new SnapshotServiceImpl({ competitors, snapshots, states, summaries, classifier, history }),
    },
  ],
  exports: [SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY, CHANGE_HISTORY, SNAPSHOT_SERVICE],
})
export class SnapshotModule {}
