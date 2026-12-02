import { UtcDaysImpl, type Clock } from '@competitor-pulse/kernel';
import type { ChangeKind, Listing, PricePoint, Snapshot, SummaryStatus } from '@competitor-pulse/contracts';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import {
  COMPARABLE_POLL,
  type SnapshotRecord,
  type SnapshotRepository,
} from '../../domain/snapshot/snapshot-repository.js';
import type {
  CurrentSnapshotServiceRequest,
  CurrentSnapshotServiceResponse,
  LastChangesSnapshotServiceRequest,
  LastChangesSnapshotServiceResponse,
  LastPollsSnapshotServiceRequest,
  LastPollsSnapshotServiceResponse,
  ListSnapshotServiceRequest,
  ListSnapshotServiceResponse,
  PricesSnapshotServiceRequest,
  PricesSnapshotServiceResponse,
  SnapshotService,
} from '../../domain/snapshot/snapshot-service.js';
import type { ChangeClassifier } from '../../domain/summary/change-classifier.js';
import type { ChangeContext, ChangeHistory } from '../../domain/summary/change-history.js';
import type { ChangeSummaryRecord, ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';

export interface SnapshotServiceImplDeps {
  competitors: CompetitorRepository;
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
  summaries: ChangeSummaryRepository;
  classifier: ChangeClassifier;
  history: ChangeHistory;
  clock: Clock;
}

export interface SnapshotServiceImplParams {
  /** The days of polls kept: every read looks no further back. */
  retentionDays: number;
}

/** What a changed poll shows of its summary. */
interface SummaryState {
  summary: string | null;
  summaryStatus: SummaryStatus;
  changes: ChangeKind[] | null;
}

interface SummaryStateRequest {
  row: ChangeSummaryRecord;
  /** Read for every change a summary written by code belongs to. */
  context: ChangeContext | undefined;
}

const PAGE_SIZE = 100;

export class SnapshotServiceImpl implements SnapshotService {
  private readonly days = new UtcDaysImpl();
  constructor(
    private readonly d: SnapshotServiceImplDeps,
    private readonly p: SnapshotServiceImplParams,
  ) {}

  async list(req: ListSnapshotServiceRequest): Promise<ListSnapshotServiceResponse> {
    await this.requireTracked(req.competitorId);
    const since = this.keptSince();
    const polls = await this.d.snapshots.find({
      where: {
        competitorId: req.competitorId,
        status: 'POLLED',
        // A poll starts before it finishes, so the cursor bounds the start too and the read skips the later days.
        createdAt: { gte: since, ...(req.before && { lt: req.before }) },
        ...(req.before && { fetchedAt: { lt: req.before } }),
        ...(req.changed && { changed: true }),
      },
      order: { by: 'fetchedAt', direction: 'desc' },
      limit: PAGE_SIZE,
    });
    const changed = polls.filter((poll) => poll.changed);
    const beforePage = await this.findBeforeChanged(req.competitorId, since, changed.at(-1));
    const previous = new Map(changed.map((poll, index) => [poll.id, changed[index + 1] ?? beforePage]));
    const rows = changed.length === 0 ? [] : await this.d.summaries.find({ where: { snapshotId: { in: changed.map((poll) => poll.id) } } });
    const rowOf = new Map(rows.map((row) => [row.snapshotId, row]));
    const contexts = await this.readContexts(changed, rows);
    const listings = await this.findListings([...polls, ...(beforePage === null ? [] : [beforePage])]);
    return polls.map((poll): Snapshot => {
      const before = previous.get(poll.id) ?? null;
      const row = rowOf.get(poll.id);
      return {
        id: poll.id.toString(),
        fetchedAt: poll.fetchedAt!.toISOString(),
        outcome: poll.outcome!,
        changed: poll.changed!,
        listing: this.listingOf(poll, listings),
        failure: poll.failure,
        previous: before && {
          outcome: before.outcome as 'LISTED' | 'NOT_LISTED',
          listing: this.listingOf(before, listings),
        },
        ...(row ? this.summaryState({ row, context: contexts.get(poll.id) }) : this.noSummary()),
      };
    });
  }

  /** A price changes only on a changed poll, so the first poll and the changed ones are enough. */
  async prices(req: PricesSnapshotServiceRequest): Promise<PricesSnapshotServiceResponse> {
    await this.requireTracked(req.competitorId);
    const since = this.keptSince();
    const first = await this.findFirst(req.competitorId, since);
    const changed = await this.findChanged(req.competitorId, since, 'asc');
    const polls = first === null ? [] : [first, ...changed];
    const listings = await this.findListings(polls);
    const points: PricePoint[] = [];
    let lastKey: string | undefined;
    for (const poll of polls) {
      const price = this.listingOf(poll, listings)?.price ?? null;
      const key = this.priceKey(price);
      if (key !== lastKey) {
        points.push({ fetchedAt: poll.fetchedAt!.toISOString(), price });
        lastKey = key;
      }
    }
    return points;
  }

  /**
   * A field keeps the time of the oldest listed poll in the newest unbroken run of its present value. Every
   * value change is a changed poll, so the changed polls and the first poll are enough to walk.
   */
  async current(req: CurrentSnapshotServiceRequest): Promise<CurrentSnapshotServiceResponse> {
    const competitorId = req.competitorId;
    await this.requireTracked(competitorId);
    const since = this.keptSince();
    const last = await this.findLast(competitorId, since);
    const changed = await this.findChanged(competitorId, since, 'desc');
    const first = await this.findFirst(competitorId, since);
    const history = first === null ? changed : [...changed, first];

    const lastKnown = last?.outcome === 'FAILED' ? await this.findPrevious(competitorId, since) : last;
    const notListedFrom =
      lastKnown?.outcome === 'NOT_LISTED' ? history.find((poll) => poll.outcome === 'NOT_LISTED')! : null;
    const lastListed = notListedFrom === null ? lastKnown : await this.findPrevious(competitorId, since, notListedFrom.id);
    const listedHistory = history.filter((poll) => poll.outcome === 'LISTED');
    const listings = await this.findListings(lastListed === null ? listedHistory : [...listedHistory, lastListed]);

    const listing = lastListed && this.listingOf(lastListed, listings);
    const unchangedSince = (key: (listing: Listing) => string | null) => {
      let at: Date | null = null;
      for (const poll of listedHistory) {
        if (key(this.listingOf(poll, listings)!) !== key(listing!)) {
          break;
        }
        at = poll.fetchedAt;
      }
      return listing === null || at === null ? null : at.toISOString();
    };
    return {
      listing,
      listedAt: lastListed?.fetchedAt?.toISOString() ?? null,
      since: {
        title: unchangedSince((value) => value.title),
        tagline: unchangedSince((value) => value.tagline),
        description: unchangedSince((value) => value.description),
        price: unchangedSince((value) => this.priceKey(value.price)),
      },
      lastPoll: last && { fetchedAt: last.fetchedAt!.toISOString(), outcome: last.outcome!, failure: last.failure },
      notListed: notListedFrom && {
        since: notListedFrom.fetchedAt!.toISOString(),
        polls: await this.d.snapshots.count({
          where: {
            competitorId,
            status: 'POLLED',
            outcome: 'NOT_LISTED',
            id: { gte: notListedFrom.id },
            createdAt: { gte: since },
          },
        }),
      },
    };
  }

  async lastPolls(req: LastPollsSnapshotServiceRequest): Promise<LastPollsSnapshotServiceResponse> {
    if (req.competitorIds.length === 0) {
      return [];
    }
    const polls = await this.d.snapshots.find({
      where: { competitorId: { in: req.competitorIds }, status: 'POLLED', createdAt: { gte: this.keptSince() } },
      newestPerCompetitor: true,
      limit: 1,
    });
    return polls.map((poll) => ({
      competitorId: poll.competitorId,
      lastPoll: { fetchedAt: poll.fetchedAt!.toISOString(), outcome: poll.outcome!, failure: poll.failure },
    }));
  }

  /** The newest changed poll of each competitor with its summary. */
  async lastChanges(req: LastChangesSnapshotServiceRequest): Promise<LastChangesSnapshotServiceResponse> {
    if (req.competitorIds.length === 0) {
      return [];
    }
    const lasts = await this.d.snapshots.find({
      where: {
        competitorId: { in: req.competitorIds },
        status: 'POLLED',
        changed: true,
        createdAt: { gte: this.keptSince() },
      },
      newestPerCompetitor: true,
      limit: 1,
    });
    if (lasts.length === 0) {
      return [];
    }
    const rows = await this.d.summaries.find({ where: { snapshotId: { in: lasts.map((poll) => poll.id) } } });
    const rowOf = new Map(rows.map((row) => [row.snapshotId, row]));
    const contexts = await this.readContexts(lasts, rows);
    return lasts.map((poll) => ({
      competitorId: poll.competitorId,
      lastChange: {
        fetchedAt: poll.fetchedAt!.toISOString(),
        ...this.summaryState({ row: rowOf.get(poll.id)!, context: contexts.get(poll.id) }),
      },
    }));
  }

  /** The newest finished poll of the competitor, failed ones included. */
  private async findLast(competitorId: string, since: Date): Promise<SnapshotRecord | null> {
    const [last] = await this.d.snapshots.find({
      where: { competitorId, status: 'POLLED', createdAt: { gte: since } },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return last ?? null;
  }

  /** The first finished poll of the competitor that is not FAILED. */
  private async findFirst(competitorId: string, since: Date): Promise<SnapshotRecord | null> {
    const [first] = await this.d.snapshots.find({
      where: { ...COMPARABLE_POLL, competitorId, createdAt: { gte: since } },
      order: { by: 'id', direction: 'asc' },
      limit: 1,
    });
    return first ?? null;
  }

  /** The last finished poll of the competitor that is not FAILED, before the given poll; left out, the newest. */
  private async findPrevious(competitorId: string, since: Date, beforeId?: bigint): Promise<SnapshotRecord | null> {
    const [previous] = await this.d.snapshots.find({
      where: {
        ...COMPARABLE_POLL,
        competitorId,
        createdAt: { gte: since },
        ...(beforeId !== undefined && { id: { lt: beforeId } }),
      },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return previous ?? null;
  }

  /**
   * What the competitor's listing was before the given changed poll. Only a changed poll changes what a competitor
   * shows, so it is the changed poll before it or, when there is none, the first poll; the same holds between the
   * changed polls of a page, which is why one read serves the whole page.
   */
  private async findBeforeChanged(
    competitorId: string,
    since: Date,
    changed?: SnapshotRecord,
  ): Promise<SnapshotRecord | null> {
    if (changed === undefined) {
      return null;
    }
    const [before] = await this.d.snapshots.find({
      where: { competitorId, status: 'POLLED', changed: true, id: { lt: changed.id }, createdAt: { gte: since } },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return before ?? (await this.findFirst(competitorId, since));
  }

  private findChanged(competitorId: string, since: Date, direction: 'asc' | 'desc'): Promise<SnapshotRecord[]> {
    return this.d.snapshots.find({
      where: { competitorId, status: 'POLLED', changed: true, createdAt: { gte: since } },
      order: { by: 'fetchedAt', direction },
    });
  }

  /** What the classifier needs for the changed polls whose summary code wrote, in a fixed number of reads. */
  private async readContexts(changed: SnapshotRecord[], rows: ChangeSummaryRecord[]): Promise<Map<bigint, ChangeContext>> {
    const byCode = new Set(rows.filter((row) => this.writtenByCode(row)).map((row) => row.snapshotId));
    const changes = changed.filter((poll) => byCode.has(poll.id)).map((snapshot) => ({ snapshot, stateId: snapshot.stateId }));
    return changes.length === 0 ? new Map<bigint, ChangeContext>() : this.d.history.read({ changes });
  }

  private writtenByCode(row: ChangeSummaryRecord): boolean {
    return row.status === 'DONE' && row.source === 'RULE';
  }

  private noSummary(): Pick<Snapshot, 'summary' | 'summaryStatus' | 'changes'> {
    return { summary: null, summaryStatus: null, changes: null };
  }

  private summaryState(req: SummaryStateRequest): SummaryState {
    const { row, context } = req;
    return {
      summary: row.status === 'DONE' && row.source === 'LLM' ? row.text : null,
      summaryStatus: row.status,
      changes: this.writtenByCode(row) ? this.changeKinds(context!) : null,
    };
  }

  /** The kinds of a change code wrote: the same classifier, over the same history, gives them again. */
  private changeKinds(context: ChangeContext): ChangeKind[] {
    const classified = this.d.classifier.classify(context.classify);
    return classified.source === 'RULE' ? classified.kinds : [];
  }

  /** The oldest start of a poll still kept. */
  private keptSince(): Date {
    return this.days.before({ time: this.d.clock.now(), days: this.p.retentionDays });
  }

  private async requireTracked(competitorId: string): Promise<void> {
    if ((await this.d.competitors.find({ where: { id: competitorId } })).length === 0) {
      throw new CompetitorNotTrackedError({ id: competitorId });
    }
  }

  private async findListings(polls: SnapshotRecord[]): Promise<Map<number, Listing>> {
    const ids = [...new Set(polls.flatMap((poll) => (poll.stateId === null ? [] : [poll.stateId])))];
    const states = await this.d.states.find({ where: { id: { in: ids } } });
    return new Map(states.map((state) => [state.id, state.listing]));
  }

  private listingOf(poll: SnapshotRecord, listings: Map<number, Listing>): Listing | null {
    return poll.stateId === null ? null : (listings.get(poll.stateId) ?? null);
  }

  /** The parsed price is compared; the text only when the price could not be read. */
  private priceKey(price: Listing['price'] | null): string {
    if (price === null) {
      return 'not listed';
    }
    return JSON.stringify(price.amount === null ? [price.text] : [price.amount, price.currency, price.period]);
  }
}
