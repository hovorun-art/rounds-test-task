import type { Listing } from '@competitor-pulse/contracts';
import type { Clock } from '@competitor-pulse/kernel';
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
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeSummaryRepository, SummarySource } from '../../domain/summary/change-summary-repository.js';

export interface CompetitorPollImplDeps {
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
  summaries: ChangeSummaryRepository;
  classifier: ChangeClassifier;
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
}

type Answer = Omit<SnapshotFinish, 'status' | 'fetchedAt'>;

/** What the source said, and for a changed poll who writes its summary (null: not changed, or classification threw). */
interface Asked {
  answer: Answer;
  summarySource: SummarySource | null;
}

interface SummarySourceRequest {
  snapshot: SnapshotRecord;
  /** The poll's listing; null when it was not listed. */
  listing: Listing | null;
  /** The state of the listing, and whether this poll just created it; null when it was not listed. */
  state: { id: number; created: boolean } | null;
  previous: SnapshotRecord;
}

export class CompetitorPollImpl implements CompetitorPoll {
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
      const asked = await this.ask(req, snapshot);
      const finished = await this.d.transaction.run({
        work: () => this.finish(snapshot, asked),
      });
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

  /** Finishes the poll while it is POLLING and, only then, writes the row of its summary. */
  private async finish(snapshot: SnapshotRecord, asked: Asked): Promise<number> {
    const finished = await this.d.snapshots.update({
      where: { id: snapshot.id, status: 'POLLING' },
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
        source: summarySource,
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
          ? await this.summarySource({
              snapshot,
              listing: null,
              state: null,
              previous: previous!,
            })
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
    const { state, created } = await this.findOrCreateState({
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
      ? await this.summarySource({
          snapshot,
          listing,
          state: { id: state.id, created },
          previous,
        })
      : null;
    return { answer, summarySource };
  }

  /** A poll of the same listing at the same time finds the state its competitor already has by the hash. */
  private async findOrCreateState(
    state: CreateListingStateRepositoryRequest,
  ): Promise<{ state: ListingStateRecord; created: boolean }> {
    const where = { competitorId: state.competitorId, hash: state.hash };
    const [found] = await this.d.states.find({ where });
    if (found) {
      return { state: found, created: false };
    }
    const created = await this.d.states.create(state);
    return created
      ? { state: created, created: true }
      : { state: (await this.d.states.find({ where }))[0]!, created: false };
  }

  /** Who writes the summary of a changed poll; null when the classification throws, the summarizer retries it later. */
  private async summarySource(req: SummarySourceRequest): Promise<SummarySource | null> {
    const { snapshot, listing, state, previous } = req;
    try {
      const returned = previous.outcome === 'NOT_LISTED';
      const [states, lastListed] = await Promise.all([
        this.d.states.find({ where: { competitorId: snapshot.competitorId } }),
        returned ? this.findLastListed(snapshot) : null,
      ]);
      const listingOf = new Map(states.map((known) => [known.id, known.listing]));
      const { source } = this.d.classifier.classify({
        listing,
        previous: {
          outcome: returned ? 'NOT_LISTED' : 'LISTED',
          listing: listingOf.get(previous.stateId ?? 0) ?? null,
        },
        lastListed: listingOf.get(lastListed?.stateId ?? 0) ?? null,
        earlier: states.filter((known) => !(state?.created && known.id === state.id)).map((known) => known.listing),
      });
      return source;
    } catch (error) {
      this.d.logger.error({
        message: 'Change could not be classified',
        details: { competitorId: snapshot.competitorId, error: String(error) },
      });
      return null;
    }
  }

  /** The last listed poll before this one: a return is compared with it, not with the delisting. */
  private async findLastListed(snapshot: SnapshotRecord): Promise<SnapshotRecord | null> {
    const [lastListed] = await this.d.snapshots.find({
      where: {
        competitorId: snapshot.competitorId,
        status: 'POLLED',
        outcome: 'LISTED',
        id: { lt: snapshot.id },
      },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return lastListed ?? null;
  }

  /** The last finished poll before this one that is not FAILED. */
  private async findPrevious(snapshot: SnapshotRecord): Promise<SnapshotRecord | null> {
    const [previous] = await this.d.snapshots.find({
      where: {
        ...COMPARABLE_POLL,
        competitorId: snapshot.competitorId,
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
