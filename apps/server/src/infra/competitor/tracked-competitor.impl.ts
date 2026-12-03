import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type {
  RequireTrackedCompetitorRequest,
  RequireTrackedCompetitorResponse,
  TrackedCompetitor,
} from '../../domain/competitor/tracked-competitor.js';

export interface TrackedCompetitorImplDeps {
  competitors: CompetitorRepository;
}

export class TrackedCompetitorImpl implements TrackedCompetitor {
  constructor(private readonly d: TrackedCompetitorImplDeps) {}

  async require(req: RequireTrackedCompetitorRequest): Promise<RequireTrackedCompetitorResponse> {
    if ((await this.d.competitors.find({ where: { id: req.id } })).length === 0) {
      throw new CompetitorNotTrackedError({ id: req.id });
    }
  }
}
