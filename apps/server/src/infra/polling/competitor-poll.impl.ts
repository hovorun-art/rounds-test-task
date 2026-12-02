import { UtcDaysImpl, type Clock } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { DatabaseTransaction } from '../../domain/database/database-transaction.js';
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
import {
  COMPARABLE_POLL,
  type SnapshotFinish,
  type SnapshotRecord,
  type SnapshotRepository,
} from '../../domain/snapshot/snapshot-repository.js';
import type { ChangeHistory } from '../../domain/summary/change-history.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeSummaryRepository, SummarySource } from '../../domain/summary/change-summary-repository.js';

export interface CompetitorPollImplDeps {
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
  summaries: ChangeSummaryRepository;
  classifier: ChangeClassifier;
  history: ChangeHistory;
  transaction: DatabaseTransaction;
  source: ListingSource;
  normalizer: ListingNormalizer;
  clock: Clock;
  logger: Logger;
}

export interface CompetitorPollImplParams {
  requestTimeoutSeconds: number;
  /** From the poll's start; no request starts later than the deadline minus the request timeout. */
  deadlineSeconds: number;
  /** The days of polls kept: the poll before is looked for no further back. */
  retentionDays: number;
}


type Answer = Omit<SnapshotFinish, 'status' | 'fetchedAt'>;

/** What the source said, and for a changed poll who writes its summary (null: not changed, or classification threw). */
interface Asked {
  answer: Answer;
  summarySource: SummarySource | null;
  /** The listing the source gave, kept to find its state again if that is deleted before the poll finishes. */
  raw?: Record<string, unknown>;
}


export class CompetitorPollImpl implements CompetitorPoll {
  private readonly days = new UtcDaysImpl();
  constructor(
    private readonly d: CompetitorPollImplDeps,
    private readonly p: CompetitorPollImplParams,
  ) {}

  async poll(req: PollCompetitorPollRequest): Promise<PollCompetitorPollResponse> {
    try {
      const snapshot = await this.d.snapshots.create({
        competitorId: req.competitorId,
        startedAt: this.d.clock.now(),
      });
      if (snapshot === null) {
        return;
      }
      const asked = await this.ask(req, snapshot);
      const finished = await this.finishOnLiveState(snapshot, asked);
      if (finished === 0) {
        this.d.logger.info({
          message: 'Poll was already finished',
          details: { competitorId: req.competitorId },
        });
      }
    } catch (error) {
      this.d.logger.error({
        message: 'Poll could not be stored',
        details: { competitorId: req.competitorId, error: String(error) },
      });
    }
  }

  /**
   * Finishes the poll. A listing state is deleted when it is old and no kept poll uses it, so a state found a moment ago
   * can be gone when the poll is saved: then the state is found or created again and the poll finishes on that.
   */
  private async finishOnLiveState(snapshot: SnapshotRecord, asked: Asked): Promise<number> {
    try {
      return await this.d.transaction.run({ work: () => this.finish(snapshot, asked) });
    } catch (error) {
      const { stateId } = asked.answer;
      if (asked.raw === undefined || stateId === null || (await this.stateExists(stateId))) {
        throw error;
      }
      const again = await this.listed(snapshot, asked.raw);
      return this.d.transaction.run({ work: () => this.finish(snapshot, again) });
    }
  }

  private async stateExists(stateId: number): Promise<boolean> {
    return (await this.d.states.find({ where: { id: { in: [stateId] } } })).length > 0;
  }

  /** Finishes the poll while it is POLLING and, only then, writes the row of its summary. */
  private async finish(snapshot: SnapshotRecord, asked: Asked): Promise<number> {
    const finished = await this.d.snapshots.update({
      // Its start names the day partition, so the update does not look for the id in every day.
      where: { id: snapshot.id, createdAt: snapshot.createdAt, status: 'POLLING' },
      data: {
        status: 'POLLED',
        fetchedAt: this.d.clock.now(),
        ...asked.answer,
      },
    });
    if (finished > 0 && asked.answer.changed) {
      const { summarySource } = asked;
      await this.d.summaries.create({
        snapshotId: snapshot.id,
        snapshotCreatedAt: snapshot.createdAt,
        source: summarySource ?? 'LLM',
        status: summarySource === 'RULE' ? 'DONE' : 'PENDING',
      });
    }
    return finished;
  }

  /** Asks the source, asking again after each 429 while a request can still end by the deadline. */
  private async ask(req: PollCompetitorPollRequest, snapshot: SnapshotRecord): Promise<Asked> {
    for (;;) {
      const answer = await this.d.source.fetch({
        competitorId: req.competitorId,
      });
      if (answer.kind === 'NOT_LISTED') {
        const previous = await this.findPrevious(snapshot);
        const answer: Answer = {
          outcome: 'NOT_LISTED',
          failure: null,
          stateId: null,
          changed: previous?.outcome === 'LISTED',
        };
        const summarySource = answer.changed
          ? await this.summarySource(snapshot, null)
          : null;
        return { answer, summarySource };
      }
      if (answer.kind === 'LISTED') {
        return this.listed(snapshot, answer.raw);
      }
      if (answer.kind === 'FAILED') {
        return {
          answer: {
            outcome: 'FAILED',
            failure: answer.failure,
            stateId: null,
            changed: false,
          },
          summarySource: null,
        };
      }
      await req.onRateLimited({ retryAfterSeconds: answer.retryAfterSeconds });
      if (!this.canRequestAgain(snapshot)) {
        return {
          answer: {
            outcome: 'FAILED',
            failure: 'RATE_LIMITED',
            stateId: null,
            changed: false,
          },
          summarySource: null,
        };
      }
    }
  }

  private async listed(snapshot: SnapshotRecord, raw: Record<string, unknown>): Promise<Asked> {
    const { listing, hash } = this.d.normalizer.normalize({ raw });
    const competitorId = snapshot.competitorId;
    const state = await this.findOrCreateState({
      competitorId,
      hash,
      listing,
      raw,
    });
    const previous = await this.findPrevious(snapshot);
    const changed = previous !== null && (previous.outcome !== 'LISTED' || previous.stateId !== state.id);
    const answer: Answer = {
      outcome: 'LISTED',
      failure: null,
      stateId: state.id,
      changed,
    };
    const summarySource = changed
      ? await this.summarySource(snapshot, state.id)
      : null;
    return { answer, summarySource, raw };
  }

  /** A poll of the same listing at the same time finds the state its competitor already has by the hash. */
  private async findOrCreateState(state: CreateListingStateRepositoryRequest): Promise<ListingStateRecord> {
    const where = { competitorId: state.competitorId, hash: state.hash };
    const [found] = await this.d.states.find({ where });
    return found ?? (await this.d.states.create(state)) ?? (await this.d.states.find({ where }))[0]!;
  }

  /** Who writes the summary of a changed poll; null when the classification throws, the summarizer retries it later. */
  private async summarySource(snapshot: SnapshotRecord, stateId: number | null): Promise<SummarySource | null> {
    try {
      const contexts = await this.d.history.read({ changes: [{ snapshot, stateId }] });
      return this.d.classifier.classify(contexts.get(snapshot.id)!.classify).source;
    } catch (error) {
      this.d.logger.error({
        message: 'Change could not be classified',
        details: { competitorId: snapshot.competitorId, error: String(error) },
      });
      return null;
    }
  }

  /** The last finished poll before this one that is not FAILED. */
  private async findPrevious(snapshot: SnapshotRecord): Promise<SnapshotRecord | null> {
    const [previous] = await this.d.snapshots.find({
      where: {
        ...COMPARABLE_POLL,
        competitorId: snapshot.competitorId,
        id: { lt: snapshot.id },
        createdAt: { gte: this.days.before({ time: snapshot.createdAt, days: this.p.retentionDays }) },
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
