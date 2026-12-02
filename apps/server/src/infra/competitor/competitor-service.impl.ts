import type { Competitor, LastChange, LastPoll } from '@competitor-pulse/contracts';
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
import type { PollingSchedule } from '../../domain/polling/polling-schedule.js';
import type { SnapshotService } from '../../domain/snapshot/snapshot-service.js';

export interface CompetitorServiceImplDeps {
  competitors: CompetitorRepository;
  snapshots: SnapshotService;
  /** Told at once of an add or remove, so this server polls the change without waiting for its refresh. */
  schedule: PollingSchedule;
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
    this.d.schedule.add({ competitorId: competitor.id });
    const [[lastPoll], [lastChange]] = await Promise.all([
      this.d.snapshots.lastPolls({ competitorIds: [competitor.id] }),
      this.d.snapshots.lastChanges({ competitorIds: [competitor.id] }),
    ]);
    return this.toContract({
      competitor,
      lastPoll: lastPoll?.lastPoll ?? null,
      lastChange: lastChange?.lastChange ?? null,
    });
  }

  async list(): Promise<ListCompetitorServiceResponse> {
    const competitors = await this.d.competitors.find({ where: {} });
    const competitorIds = competitors.map((competitor) => competitor.id);
    const [lastPolls, lastChanges] = await Promise.all([
      this.d.snapshots.lastPolls({ competitorIds }),
      this.d.snapshots.lastChanges({ competitorIds }),
    ]);
    const lastPollOf = new Map(lastPolls.map((entry) => [entry.competitorId, entry.lastPoll]));
    const lastChangeOf = new Map(lastChanges.map((entry) => [entry.competitorId, entry.lastChange]));
    return competitors.map((competitor) =>
      this.toContract({
        competitor,
        lastPoll: lastPollOf.get(competitor.id) ?? null,
        lastChange: lastChangeOf.get(competitor.id) ?? null,
      }),
    );
  }

  async remove(req: RemoveCompetitorServiceRequest): Promise<RemoveCompetitorServiceResponse> {
    if (!(await this.d.competitors.delete({ where: { id: req.id } }))) {
      throw new CompetitorNotTrackedError({ id: req.id });
    }
    this.d.schedule.remove({ competitorId: req.id });
  }

  private toContract(req: {
    competitor: CompetitorRecord;
    lastPoll: LastPoll | null;
    lastChange: LastChange | null;
  }): Competitor {
    const { competitor, lastPoll, lastChange } = req;
    return { id: competitor.id, createdAt: competitor.createdAt.toISOString(), lastPoll, lastChange };
  }
}
