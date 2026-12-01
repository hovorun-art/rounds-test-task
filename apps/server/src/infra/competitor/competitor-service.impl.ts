import type { Clock } from '@competitor-pulse/kernel';
import { CompetitorAlreadyTrackedError, CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRecord, CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type {
  AddCompetitorServiceRequest,
  AddCompetitorServiceResponse,
  CompetitorService,
  ListCompetitorServiceResponse,
  RemoveCompetitorServiceRequest,
  RemoveCompetitorServiceResponse,
} from '../../domain/competitor/competitor-service.js';

export interface CompetitorServiceImplDeps {
  competitors: CompetitorRepository;
  clock: Clock;
}

export class CompetitorServiceImpl implements CompetitorService {
  constructor(private readonly d: CompetitorServiceImplDeps) {}

  async add(req: AddCompetitorServiceRequest): Promise<AddCompetitorServiceResponse> {
    const addedAt = this.d.clock.now();
    const competitor =
      (await this.d.competitors.create({ id: req.id, addedAt })) ??
      (await this.d.competitors.trackAgain({ id: req.id, addedAt }));
    if (!competitor) {
      throw new CompetitorAlreadyTrackedError({ id: req.id });
    }
    return this.toContract(competitor);
  }

  async list(): Promise<ListCompetitorServiceResponse> {
    const competitors = await this.d.competitors.listTracked();
    return competitors.map((competitor) => this.toContract(competitor));
  }

  async remove(req: RemoveCompetitorServiceRequest): Promise<RemoveCompetitorServiceResponse> {
    const removed = await this.d.competitors.remove({ id: req.id, removedAt: this.d.clock.now() });
    if (!removed) {
      throw new CompetitorNotTrackedError({ id: req.id });
    }
  }

  private toContract(competitor: CompetitorRecord): AddCompetitorServiceResponse {
    return { id: competitor.id, addedAt: competitor.addedAt.toISOString() };
  }
}
