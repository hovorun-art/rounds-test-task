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
}

export class CompetitorServiceImpl implements CompetitorService {
  constructor(private readonly d: CompetitorServiceImplDeps) {}

  /** A new id is created; a deleted one is brought back; an id tracked now matches neither. */
  async add(req: AddCompetitorServiceRequest): Promise<AddCompetitorServiceResponse> {
    const competitor =
      (await this.d.competitors.create({ id: req.id })) ??
      (await this.d.competitors.update({ id: req.id, deleted: true, data: { deletedAt: null } }));
    if (!competitor) {
      throw new CompetitorAlreadyTrackedError({ id: req.id });
    }
    return this.toContract(competitor);
  }

  async list(): Promise<ListCompetitorServiceResponse> {
    const competitors = await this.d.competitors.list();
    return competitors.map((competitor) => this.toContract(competitor));
  }

  async remove(req: RemoveCompetitorServiceRequest): Promise<RemoveCompetitorServiceResponse> {
    if (!(await this.d.competitors.remove({ id: req.id }))) {
      throw new CompetitorNotTrackedError({ id: req.id });
    }
  }

  private toContract(competitor: CompetitorRecord): AddCompetitorServiceResponse {
    return { id: competitor.id, createdAt: competitor.createdAt.toISOString() };
  }
}
