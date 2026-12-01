import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { LISTING_STATE_REPOSITORY, type ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { SNAPSHOT_SERVICE } from '../../domain/snapshot/snapshot-service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaListingStateRepository } from '../../infra/snapshot/prisma-listing-state-repository.js';
import { PrismaSnapshotRepository } from '../../infra/snapshot/prisma-snapshot-repository.js';
import { SnapshotServiceImpl } from '../../infra/snapshot/snapshot-service.impl.js';
import { CompetitorRepositoryModule } from '../competitor/competitor-repository.module.js';
import { PRISMA_CLIENT } from '../database/database.module.js';
import { SnapshotController } from './snapshot.controller.js';

@Module({
  imports: [CompetitorRepositoryModule],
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
      provide: SNAPSHOT_SERVICE,
      inject: [COMPETITOR_REPOSITORY, SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY],
      useFactory: (competitors: CompetitorRepository, snapshots: SnapshotRepository, states: ListingStateRepository) =>
        new SnapshotServiceImpl({ competitors, snapshots, states }),
    },
  ],
  exports: [SNAPSHOT_REPOSITORY, LISTING_STATE_REPOSITORY, SNAPSHOT_SERVICE],
})
export class SnapshotModule {}
