import { ListingFieldSchema, type Listing, type ListingField } from '@competitor-pulse/contracts';
import { UtcDaysImpl, type Clock } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import type { BannerService } from '../../domain/banner/banner-service.js';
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
  type SnapshotWhere,
} from '../../domain/snapshot/snapshot-repository.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type {
  ChangeSummaryRepository,
  CreateChangeSummaryRepositoryRequest,
} from '../../domain/summary/change-summary-repository.js';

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
  banners: BannerService;
}

export interface CompetitorPollImplParams {
  requestTimeoutSeconds: number;
  /** From the poll's start; no request starts later than the deadline minus the request timeout. */
  deadlineSeconds: number;
  /** The days of polls kept: the poll before is looked for no further back. */
  retentionDays: number;
  /** Listed polls in a row that lack a field before it counts as removed. */
  removalPolls: number;
}


type Answer = Omit<SnapshotFinish, 'status' | 'fetchedAt'>;

/** The summary row of a changed poll, without the poll it belongs to. */
type Summary = Omit<CreateChangeSummaryRepositoryRequest, 'snapshotId' | 'snapshotCreatedAt'>;

/** What the source said and, for a changed poll, its summary row. */
interface Asked {
  answer: Answer;
  summary: Summary | null;
  /** The promo banner of a listed answer; null or absent when it shows none. */
  banner?: string | null;
}

/** A changed poll: the listing it found (null when not listed), and what it is compared with. */
interface Change {
  after: ListingStateRecord | null;
  beforeStateId: number | null;
  returned: boolean;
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
      const finished = await this.d.transaction.run({ work: () => this.finish(snapshot, asked) });
      if (finished === 0) {
        this.d.logger.info({
          message: 'Poll was already finished',
          details: { competitorId: req.competitorId },
        });
      } else if (asked.banner) {
        await this.keepBanner(snapshot, asked.banner);
      }
    } catch (error) {
      this.d.logger.error({
        message: 'Poll could not be stored',
        details: { competitorId: req.competitorId, error: String(error) },
      });
    }
  }

  /** Marks the banner of a stored listed poll; a failure is only logged, the poll stays as stored. */
  private async keepBanner(snapshot: SnapshotRecord, text: string): Promise<void> {
    try {
      await this.d.banners.see({ competitorId: snapshot.competitorId, text, seenAt: snapshot.createdAt });
    } catch (error) {
      this.d.logger.error({
        message: 'Banner could not be stored',
        details: { competitorId: snapshot.competitorId, error: String(error) },
      });
    }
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
    if (finished > 0 && asked.summary !== null) {
      await this.d.summaries.create({ snapshotId: snapshot.id, snapshotCreatedAt: snapshot.createdAt, ...asked.summary });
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
        const changed = previous?.outcome === 'LISTED';
        const answer: Answer = { outcome: 'NOT_LISTED', failure: null, stateId: null, changed, missing: [] };
        const summary = changed
          ? await this.summary(snapshot, { after: null, beforeStateId: previous.stateId, returned: false })
          : null;
        return { answer, summary };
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
            missing: [],
          },
          summary: null,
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
            missing: [],
          },
          summary: null,
        };
      }
    }
  }

  private async listed(snapshot: SnapshotRecord, raw: Record<string, unknown>): Promise<Asked> {
    const [previous, recent] = await Promise.all([
      this.findPrevious(snapshot),
      this.findListed(snapshot, Math.max(this.p.removalPolls - 1, 1)),
    ]);
    const lastListed = recent[0] ?? null;
    const { listing, hash, missing, banner } = this.d.normalizer.normalize({
      raw,
      before: await this.listingOf(lastListed),
      keep: this.keptFields(recent),
    });
    const state = await this.markOrCreateState(snapshot, { competitorId: snapshot.competitorId, hash, listing, raw });
    const changed = previous !== null && (previous.outcome !== 'LISTED' || previous.stateId !== state.id);
    const answer: Answer = { outcome: 'LISTED', failure: null, stateId: state.id, changed, missing };
    if (!changed) {
      return { answer, summary: null, banner };
    }
    const returned = previous.outcome === 'NOT_LISTED';
    const beforeStateId = returned ? (lastListed?.stateId ?? null) : previous.stateId;
    return { answer, summary: await this.summary(snapshot, { after: state, beforeStateId, returned }), banner };
  }

  /** The listing of a listed poll; null when there is none or its state was deleted. */
  private async listingOf(poll: SnapshotRecord | null): Promise<Listing | null> {
    if (poll?.stateId == null) {
      return null;
    }
    const [state] = await this.d.states.find({ where: { id: { in: [poll.stateId] } } });
    return state?.listing ?? null;
  }

  /** The fields to keep from the last listed poll: all but those every one of the last `removalPolls - 1` listed polls lacked. */
  private keptFields(recent: SnapshotRecord[]): ListingField[] {
    const run = recent.slice(0, this.p.removalPolls - 1);
    const complete = run.length === this.p.removalPolls - 1;
    return ListingFieldSchema.options.filter((field) => !(complete && run.every((poll) => poll.missing.includes(field))));
  }

  /** Marks the state the competitor has for the hash, or adds it; a poll adding it at the same time leaves it to mark. */
  private async markOrCreateState(
    snapshot: SnapshotRecord,
    state: CreateListingStateRepositoryRequest,
  ): Promise<ListingStateRecord> {
    const marked = { where: { competitorId: state.competitorId, hash: state.hash }, data: { usedAt: snapshot.createdAt } };
    return (await this.d.states.update(marked)) ?? (await this.d.states.create(state)) ?? (await this.d.states.update(marked))!;
  }

  /**
   * Marks the listing before used, classifies the change from the two listings and, when the LLM writes it, takes the
   * text of a done LLM summary of the same pair. The listing before deleted under the poll fails it: nothing is stored.
   */
  private async summary(snapshot: SnapshotRecord, change: Change): Promise<Summary> {
    const before = change.beforeStateId === null ? null : await this.markBefore(snapshot, change.beforeStateId);
    const classified = this.d.classifier.classify({
      listing: change.after?.listing ?? null,
      before: before?.listing ?? null,
      returned: change.returned,
    });
    const pair = { beforeStateId: change.beforeStateId, afterStateId: change.after?.id ?? null };
    if (classified.source === 'RULE') {
      return { ...pair, kinds: classified.kinds, source: 'RULE', status: 'DONE' };
    }
    const text = await this.reusedText(snapshot, pair);
    return text === null ? { ...pair, source: 'LLM', status: 'PENDING' } : { ...pair, source: 'LLM', status: 'DONE', text };
  }

  private async markBefore(snapshot: SnapshotRecord, stateId: number): Promise<ListingStateRecord> {
    const before = await this.d.states.update({ where: { id: stateId }, data: { usedAt: snapshot.createdAt } });
    if (before === null) {
      throw new Error(`The listing state ${stateId} was deleted before the poll could compare with it`);
    }
    return before;
  }

  /** The text of a done LLM summary of the pair; null when there is none or it cannot be looked up. */
  private async reusedText(
    snapshot: SnapshotRecord,
    pair: { beforeStateId: number | null; afterStateId: number | null },
  ): Promise<string | null> {
    try {
      const [done] = await this.d.summaries.find({ where: { ...pair, status: 'DONE', source: 'LLM' }, limit: 1 });
      return done?.text ?? null;
    } catch (error) {
      this.d.logger.error({
        message: 'Summary to reuse could not be looked up',
        details: { competitorId: snapshot.competitorId, error: String(error) },
      });
      return null;
    }
  }

  /** The last finished poll before this one that is not FAILED. */
  private findPrevious(snapshot: SnapshotRecord): Promise<SnapshotRecord | null> {
    return this.findLastBefore(snapshot, COMPARABLE_POLL);
  }

  private async findLastBefore(snapshot: SnapshotRecord, where: SnapshotWhere): Promise<SnapshotRecord | null> {
    const [last] = await this.findBefore(snapshot, where, 1);
    return last ?? null;
  }

  /** The last `limit` listed polls before this one, the newest first. */
  private findListed(snapshot: SnapshotRecord, limit: number): Promise<SnapshotRecord[]> {
    return this.findBefore(snapshot, { status: 'POLLED', outcome: 'LISTED' }, limit);
  }

  /** The last `limit` polls before this one that match `where`, within the retention, the newest first. */
  private findBefore(snapshot: SnapshotRecord, where: SnapshotWhere, limit: number): Promise<SnapshotRecord[]> {
    return this.d.snapshots.find({
      where: {
        ...where,
        competitorId: snapshot.competitorId,
        id: { lt: snapshot.id },
        createdAt: { gte: this.days.before({ time: snapshot.createdAt, days: this.p.retentionDays }) },
      },
      order: { by: 'id', direction: 'desc' },
      limit,
    });
  }

  private canRequestAgain(snapshot: SnapshotRecord): boolean {
    const latestStart = snapshot.createdAt.getTime() + (this.p.deadlineSeconds - this.p.requestTimeoutSeconds) * 1000;
    return this.d.clock.now().getTime() <= latestStart;
  }
}
