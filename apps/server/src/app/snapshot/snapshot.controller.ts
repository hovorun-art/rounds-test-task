import {
  type CurrentListing,
  type PricePointList,
  type SnapshotList,
  SnapshotListQuerySchema,
} from '@competitor-pulse/contracts';
import { DomainError } from '@competitor-pulse/kernel';
import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { SNAPSHOT_SERVICE, type SnapshotService } from '../../domain/snapshot/snapshot-service.js';

@Controller('competitors/:id')
export class SnapshotController {
  constructor(@Inject(SNAPSHOT_SERVICE) private readonly snapshots: SnapshotService) {}

  @Get('snapshots')
  list(@Param('id') id: string, @Query() query: unknown): Promise<SnapshotList> {
    const { before, changed } = this.parse(query);
    return this.snapshots.list({
      competitorId: id,
      before: before ? new Date(before) : undefined,
      changed: changed ? true : undefined,
    });
  }

  @Get('prices')
  prices(@Param('id') id: string): Promise<PricePointList> {
    return this.snapshots.prices({ competitorId: id });
  }

  @Get('current')
  current(@Param('id') id: string): Promise<CurrentListing> {
    return this.snapshots.current({ competitorId: id });
  }

  private parse(query: unknown) {
    const result = SnapshotListQuerySchema.safeParse(query);
    if (!result.success) {
      throw new DomainError({
        code: 'VALIDATION_FAILED',
        message: 'Invalid query',
        details: { issues: result.error.issues },
      });
    }
    return result.data;
  }
}
