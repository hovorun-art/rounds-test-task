import { type Clock, CLOCK, SLEEPER, type Sleeper } from '@competitor-pulse/kernel';
import { LOGGER, type Logger } from '@competitor-pulse/service-kit';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { TRACKED_COMPETITOR, type TrackedCompetitor } from '../../domain/competitor/tracked-competitor.js';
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
import {
  CHANGE_SUMMARY_REPOSITORY,
  type ChangeSummaryRepository,
} from '../../domain/summary/change-summary-repository.js';
import { SUMMARY_TEXT, type SummaryText } from '../../domain/summary/summary-text.js';
import { SummaryTextImpl } from '../../infra/summary/summary-text.impl.js';
import { CompetitorRepositoryModule } from '../competitor/competitor-repository.module.js';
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
    { provide: SUMMARY_TEXT, useFactory: () => new SummaryTextImpl() },
    {
      provide: SNAPSHOT_SERVICE,
      inject: [
        TRACKED_COMPETITOR,
        SNAPSHOT_REPOSITORY,
        LISTING_STATE_REPOSITORY,
        CHANGE_SUMMARY_REPOSITORY,
        SUMMARY_TEXT,
        CLOCK,
        SERVER_CONFIG,
      ],
      useFactory: (
        tracked: TrackedCompetitor,
        snapshots: SnapshotRepository,
        states: ListingStateRepository,
        summaries: ChangeSummaryRepository,
        summaryText: SummaryText,
        clock: Clock,
        config: ServerConfig,
      ) =>
        new SnapshotServiceImpl(
          { tracked, snapshots, states, summaries, summaryText, clock },
          { retentionDays: config.HISTORY_RETENTION_DAYS },
        ),
    },
  ],
  exports: [SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY, SNAPSHOT_SERVICE],
})
export class SnapshotModule {}
