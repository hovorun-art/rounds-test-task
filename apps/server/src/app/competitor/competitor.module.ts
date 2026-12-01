import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { COMPETITOR_SERVICE } from '../../domain/competitor/competitor-service.js';
import { SNAPSHOT_SERVICE, type SnapshotService } from '../../domain/snapshot/snapshot-service.js';
import { CompetitorServiceImpl } from '../../infra/competitor/competitor-service.impl.js';
import { SnapshotModule } from '../snapshot/snapshot.module.js';
import { CompetitorRepositoryModule } from './competitor-repository.module.js';
import { CompetitorController } from './competitor.controller.js';

@Module({
  imports: [CompetitorRepositoryModule, SnapshotModule],
  controllers: [CompetitorController],
  providers: [
    {
      provide: COMPETITOR_SERVICE,
      inject: [COMPETITOR_REPOSITORY, SNAPSHOT_SERVICE],
      useFactory: (competitors: CompetitorRepository, snapshots: SnapshotService) =>
        new CompetitorServiceImpl({ competitors, snapshots }),
    },
  ],
})
export class CompetitorModule {}
