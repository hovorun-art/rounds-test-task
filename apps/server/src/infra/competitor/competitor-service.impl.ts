import type { Competitor, LastPoll } from '@competitor-pulse/contracts';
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
import type { SnapshotService } from '../../domain/snapshot/snapshot-service.js';

export interface CompetitorServiceImplDeps {
  competitors: CompetitorRepository;
  snapshots: SnapshotService;
}

export class CompetitorServiceImpl implements CompetitorService {
  constructor(private readonly d: CompetitorServiceImplDeps) {}

  /** A new id is created; a deleted one is brought back; an id tracked now matches neither. */
  async add(req: AddCompetitorServiceRequest): Promise<AddCompetitorServiceResponse> {
    const competitor =
      (await this.d.competitors.create({ id: req.id })) ??
      (await this.d.competitors.update({ where: { id: req.id, deleted: true }, data: { deletedAt: null } }));
    if (!competitor) {
      throw new CompetitorAlreadyTrackedError({ id: req.id });
    }
    const [lastPoll] = await this.d.snapshots.lastPolls({ competitorIds: [competitor.id] });
    return this.toContract(competitor, lastPoll?.lastPoll ?? null);
  }

  async list(): Promise<ListCompetitorServiceResponse> {
    const competitors = await this.d.competitors.find({ where: {} });
    const lastPolls = await this.d.snapshots.lastPolls({ competitorIds: competitors.map((competitor) => competitor.id) });
    const lastPollOf = new Map(lastPolls.map((entry) => [entry.competitorId, entry.lastPoll]));
    return competitors.map((competitor) => this.toContract(competitor, lastPollOf.get(competitor.id) ?? null));
  }

  async remove(req: RemoveCompetitorServiceRequest): Promise<RemoveCompetitorServiceResponse> {
    if (!(await this.d.competitors.delete({ where: { id: req.id } }))) {
      throw new CompetitorNotTrackedError({ id: req.id });
    }
  }

  private toContract(competitor: CompetitorRecord, lastPoll: LastPoll | null): Competitor {
    return { id: competitor.id, createdAt: competitor.createdAt.toISOString(), lastPoll, lastChange: null };
  }
}
