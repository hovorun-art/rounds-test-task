import { type Clock, CLOCK, SLEEPER, type Sleeper } from '@competitor-pulse/kernel';
import { LOGGER, type Logger } from '@competitor-pulse/service-kit';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { LISTING_STATE_REPOSITORY, type ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { PARTITION_JOB, type PartitionJob } from '../../domain/snapshot/partition-job.js';
import { SNAPSHOT_PARTITIONS, type SnapshotPartitions } from '../../domain/snapshot/snapshot-partitions.js';
import { SNAPSHOT_SERVICE } from '../../domain/snapshot/snapshot-service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { PartitionJobImpl } from '../../infra/snapshot/partition-job.impl.js';
import { PostgresSnapshotPartitions } from '../../infra/snapshot/postgres-snapshot-partitions.js';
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
import { SystemClock } from '../../infra/time/system-clock.js';
import { TimerSleeper } from '../../infra/time/timer-sleeper.js';
import { PRISMA_CLIENT } from '../database/database.module.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';
import { ChangeSummaryRepositoryModule } from '../summary/change-summary-repository.module.js';
import { SnapshotController } from './snapshot.controller.js';

/** Starts the partition job with the app and stops it before the database closes. */
@Injectable()
export class PartitionLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  constructor(@Inject(PARTITION_JOB) private readonly job: PartitionJob) {}

  onApplicationBootstrap(): void {
    this.job.start();
  }

  beforeApplicationShutdown(): Promise<void> {
    return this.job.stop();
  }
}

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
    { provide: CLOCK, useValue: new SystemClock() },
    { provide: SLEEPER, useValue: new TimerSleeper() },
    {
      provide: SNAPSHOT_PARTITIONS,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PostgresSnapshotPartitions({ prisma }),
    },
    {
      provide: PARTITION_JOB,
      inject: [SNAPSHOT_PARTITIONS, CLOCK, SLEEPER, LOGGER, SERVER_CONFIG],
      useFactory: (partitions: SnapshotPartitions, clock: Clock, sleeper: Sleeper, logger: Logger, config: ServerConfig) =>
        new PartitionJobImpl(
          { partitions, clock, sleeper, logger },
          {
            retentionDays: config.HISTORY_RETENTION_DAYS,
            daysAhead: config.PARTITION_DAYS_AHEAD,
            maxAttempts: config.PARTITION_MAX_ATTEMPTS,
            backoffSeconds: config.PARTITION_BACKOFF_SECONDS,
          },
        ),
    },
    PartitionLifecycle,
    {
      provide: CHANGE_HISTORY,
      inject: [SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY, SERVER_CONFIG],
      useFactory: (snapshots: SnapshotRepository, states: ListingStateRepository, config: ServerConfig) =>
        new ChangeHistoryImpl({ snapshots, states }, { retentionDays: config.HISTORY_RETENTION_DAYS }),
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
        CLOCK,
        SERVER_CONFIG,
      ],
      useFactory: (
        competitors: CompetitorRepository,
        snapshots: SnapshotRepository,
        states: ListingStateRepository,
        summaries: ChangeSummaryRepository,
        classifier: ChangeClassifier,
        history: ChangeHistory,
        clock: Clock,
        config: ServerConfig,
      ) =>
        new SnapshotServiceImpl(
          { competitors, snapshots, states, summaries, classifier, history, clock },
          { retentionDays: config.HISTORY_RETENTION_DAYS },
        ),
    },
  ],
  exports: [SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY, CHANGE_HISTORY, SNAPSHOT_SERVICE],
})
export class SnapshotModule {}
