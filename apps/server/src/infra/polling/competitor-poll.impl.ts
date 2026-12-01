import type { Clock } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { ListingNormalizer } from '../../domain/listing/listing-normalizer.js';
import type { ListingSource } from '../../domain/listing/listing-source.js';
import type {
  CompetitorPoll,
  PollCompetitorPollRequest,
  PollCompetitorPollResponse,
} from '../../domain/polling/competitor-poll.js';
import type {
  CreateListingStateRepositoryRequest,
  ListingStateRecord,
  ListingStateRepository,
} from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotFinish, SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';

export interface CompetitorPollImplDeps {
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
  source: ListingSource;
  normalizer: ListingNormalizer;
  clock: Clock;
  logger: Logger;
}

export interface CompetitorPollImplParams {
  requestTimeoutSeconds: number;
  /** From the poll's start; no request starts later than the deadline minus the request timeout. */
  deadlineSeconds: number;
}

type Answer = Omit<SnapshotFinish, 'status' | 'fetchedAt'>;

export class CompetitorPollImpl implements CompetitorPoll {
  constructor(
    private readonly d: CompetitorPollImplDeps,
    private readonly p: CompetitorPollImplParams,
  ) {}

  async poll(req: PollCompetitorPollRequest): Promise<PollCompetitorPollResponse> {
    try {
      const snapshot = await this.d.snapshots.create({ competitorId: req.competitorId, startedAt: this.d.clock.now() });
      const answer = await this.ask(req, snapshot);
      const finished = await this.d.snapshots.update({
        where: { id: snapshot.id, status: 'POLLING' },
        data: { status: 'POLLED', fetchedAt: this.d.clock.now(), ...answer },
      });
      if (finished === 0) {
        this.d.logger.info({ message: 'Poll was already finished', details: { competitorId: req.competitorId } });
      }
    } catch (error) {
      this.d.logger.error({
        message: 'Poll could not be stored',
        details: { competitorId: req.competitorId, error: String(error) },
      });
    }
  }

  /** Asks the source, asking again after each 429 while a request can still end by the deadline. */
  private async ask(req: PollCompetitorPollRequest, snapshot: SnapshotRecord): Promise<Answer> {
    for (;;) {
      const answer = await this.d.source.fetch({ competitorId: req.competitorId });
      if (answer.kind === 'NOT_LISTED') {
        const previous = await this.findPrevious(snapshot);
        return { outcome: 'NOT_LISTED', failure: null, stateId: null, changed: previous?.outcome === 'LISTED' };
      }
      if (answer.kind === 'LISTED') {
        return this.listed(snapshot, answer.raw);
      }
      if (answer.kind === 'FAILED') {
        return { outcome: 'FAILED', failure: answer.failure, stateId: null, changed: false };
      }
      await req.onRateLimited({ retryAfterSeconds: answer.retryAfterSeconds });
      if (!this.canRequestAgain(snapshot)) {
        return { outcome: 'FAILED', failure: 'RATE_LIMITED', stateId: null, changed: false };
      }
    }
  }

  private async listed(snapshot: SnapshotRecord, raw: Record<string, unknown>): Promise<Answer> {
    const { listing, hash } = this.d.normalizer.normalize({ raw });
    const competitorId = snapshot.competitorId;
    const state = await this.findOrCreateState({ competitorId, hash, listing, raw });
    const previous = await this.findPrevious(snapshot);
    const changed = previous !== null && (previous.outcome !== 'LISTED' || previous.stateId !== state.id);
    return { outcome: 'LISTED', failure: null, stateId: state.id, changed };
  }

  /** A poll of the same listing at the same time finds the state its competitor already has by the hash. */
  private async findOrCreateState(state: CreateListingStateRepositoryRequest): Promise<ListingStateRecord> {
    const where = { competitorId: state.competitorId, hash: state.hash };
    const [found] = await this.d.states.find({ where });
    return found ?? (await this.d.states.create(state)) ?? (await this.d.states.find({ where }))[0]!;
  }

  /** The last finished poll before this one that is not FAILED. */
  private async findPrevious(snapshot: SnapshotRecord): Promise<SnapshotRecord | null> {
    const [previous] = await this.d.snapshots.find({
      where: {
        competitorId: snapshot.competitorId,
        status: 'POLLED',
        outcome: { not: 'FAILED' },
        id: { lt: snapshot.id },
      },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return previous ?? null;
  }

  private canRequestAgain(snapshot: SnapshotRecord): boolean {
    const latestStart = snapshot.createdAt.getTime() + (this.p.deadlineSeconds - this.p.requestTimeoutSeconds) * 1000;
    return this.d.clock.now().getTime() <= latestStart;
  }
}
