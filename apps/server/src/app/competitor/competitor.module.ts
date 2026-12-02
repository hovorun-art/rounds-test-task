import { Module } from '@nestjs/common';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { COMPETITOR_SERVICE } from '../../domain/competitor/competitor-service.js';
import { POLLING_SCHEDULE, type PollingSchedule } from '../../domain/polling/polling-schedule.js';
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
      inject: [COMPETITOR_REPOSITORY, SNAPSHOT_SERVICE, POLLING_SCHEDULE],
      useFactory: (competitors: CompetitorRepository, snapshots: SnapshotService, schedule: PollingSchedule) =>
        new CompetitorServiceImpl({ competitors, snapshots, schedule }),
    },
  ],
})
export class CompetitorModule {}
