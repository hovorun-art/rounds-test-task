import { UtcDaysImpl, type Clock } from '@competitor-pulse/kernel';
import type { ChangeKind, Listing, PricePoint, Snapshot, SummarySource, SummaryStatus } from '@competitor-pulse/contracts';
import type { TrackedCompetitor } from '../../domain/competitor/tracked-competitor.js';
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
import type { ChangeSummaryRecord, ChangeSummaryRepository } from '../../domain/summary/change-summary-repository.js';
import type { SummaryText } from '../../domain/summary/summary-text.js';

export interface SnapshotServiceImplDeps {
  tracked: TrackedCompetitor;
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
  summaries: ChangeSummaryRepository;
  summaryText: SummaryText;
  clock: Clock;
}

export interface SnapshotServiceImplParams {
  /** The days of polls kept: every read looks no further back. */
  retentionDays: number;
}

/** What a changed poll shows of its summary. */
interface SummaryState {
  summary: string | null;
  summarySource: SummarySource | null;
  summaryStatus: SummaryStatus;
  changes: ChangeKind[] | null;
}

const PAGE_SIZE = 100;

export class SnapshotServiceImpl implements SnapshotService {
  private readonly days = new UtcDaysImpl();
  constructor(
    private readonly d: SnapshotServiceImplDeps,
    private readonly p: SnapshotServiceImplParams,
  ) {}

  async list(req: ListSnapshotServiceRequest): Promise<ListSnapshotServiceResponse> {
    const since = this.keptSince();
    const [, polls] = await Promise.all([
      this.d.tracked.require({ id: req.competitorId }),
      this.d.snapshots.find({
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
      }),
    ]);
    const changed = polls.filter((poll) => poll.changed);
    const [beforePage, rows] = await Promise.all([
      this.findBeforeChanged(req.competitorId, since, changed.at(-1)),
      changed.length === 0 ? [] : this.d.summaries.find({ where: { snapshotId: { in: changed.map((poll) => poll.id) } } }),
    ]);
    const previous = new Map(changed.map((poll, index) => [poll.id, changed[index + 1] ?? beforePage]));
    const rowOf = new Map(rows.map((row) => [row.snapshotId, row]));
    const listings = await this.findListings([
      ...[...polls, ...(beforePage === null ? [] : [beforePage])].map((poll) => poll.stateId),
      ...this.codeStateIds(rows),
    ]);
    return polls.map((poll): Snapshot => {
      const before = previous.get(poll.id) ?? null;
      const row = rowOf.get(poll.id);
      const listing = this.listingOf(poll.stateId, listings);
      return {
        id: poll.id.toString(),
        fetchedAt: poll.fetchedAt!.toISOString(),
        outcome: poll.outcome!,
        changed: poll.changed!,
        title: listing?.title ?? null,
        tagline: listing?.tagline ?? null,
        price: listing?.price.text ?? null,
        description: listing?.description ?? null,
        listing,
        missing: poll.missing,
        failure: poll.failure,
        previous: before && {
          outcome: before.outcome as 'LISTED' | 'NOT_LISTED',
          listing: this.listingOf(before.stateId, listings),
        },
        ...(row ? this.summaryState(row, listings) : this.noSummary()),
      };
    });
  }

  /** A price changes only on a changed poll, so the first poll and the changed ones are enough. */
  async prices(req: PricesSnapshotServiceRequest): Promise<PricesSnapshotServiceResponse> {
    const since = this.keptSince();
    const [, first, changed] = await Promise.all([
      this.d.tracked.require({ id: req.competitorId }),
      this.findFirst(req.competitorId, since),
      this.findChanged(req.competitorId, since, 'asc'),
    ]);
    const polls = first === null ? [] : [first, ...changed];
    const listings = await this.findListings(polls.map((poll) => poll.stateId));
    const points: PricePoint[] = [];
    let lastKey: string | undefined;
    for (const poll of polls) {
      const price = this.listingOf(poll.stateId, listings)?.price ?? null;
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
    const since = this.keptSince();
    const [, last, changed, first] = await Promise.all([
      this.d.tracked.require({ id: competitorId }),
      this.findLast(competitorId, since),
      this.findChanged(competitorId, since, 'desc'),
      this.findFirst(competitorId, since),
    ]);
    const history = first === null ? changed : [...changed, first];

    const lastKnown = last?.outcome === 'FAILED' ? await this.findPrevious(competitorId, since) : last;
    const notListedFrom =
      lastKnown?.outcome === 'NOT_LISTED' ? history.find((poll) => poll.outcome === 'NOT_LISTED')! : null;
    const [lastListed, notListedPolls] = await Promise.all([
      notListedFrom === null ? lastKnown : this.findPrevious(competitorId, since, notListedFrom.id),
      notListedFrom === null ? 0 : this.countNotListed(competitorId, since, notListedFrom),
    ]);
    const listedHistory = history.filter((poll) => poll.outcome === 'LISTED');
    const listings = await this.findListings(
      (lastListed === null ? listedHistory : [...listedHistory, lastListed]).map((poll) => poll.stateId),
    );

    const listing = lastListed && this.listingOf(lastListed.stateId, listings);
    const unchangedSince = (key: (listing: Listing) => string | null) => {
      let at: Date | null = null;
      for (const poll of listedHistory) {
        if (key(this.listingOf(poll.stateId, listings)!) !== key(listing!)) {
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
      notListed: notListedFrom && { since: notListedFrom.fetchedAt!.toISOString(), polls: notListedPolls },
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
    const listings = await this.findListings(this.codeStateIds(rows));
    return lasts.map((poll) => ({
      competitorId: poll.competitorId,
      lastChange: {
        fetchedAt: poll.fetchedAt!.toISOString(),
        ...this.summaryState(rowOf.get(poll.id)!, listings),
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

  /** The not-listed polls from the first of the current not-listed run on. */
  private countNotListed(competitorId: string, since: Date, from: SnapshotRecord): Promise<number> {
    return this.d.snapshots.count({
      where: { competitorId, status: 'POLLED', outcome: 'NOT_LISTED', id: { gte: from.id }, createdAt: { gte: since } },
    });
  }

  private findChanged(competitorId: string, since: Date, direction: 'asc' | 'desc'): Promise<SnapshotRecord[]> {
    return this.d.snapshots.find({
      where: { competitorId, status: 'POLLED', changed: true, createdAt: { gte: since } },
      order: { by: 'fetchedAt', direction },
    });
  }

  private noSummary(): Pick<Snapshot, 'summary' | 'summarySource' | 'summaryStatus' | 'changes'> {
    return { summary: null, summarySource: null, summaryStatus: null, changes: null };
  }

  /** The text the LLM wrote, or the text written now from the kinds code stored and the change's two listings. */
  private summaryState(row: ChangeSummaryRecord, listings: Map<number, Listing>): SummaryState {
    if (row.status !== 'DONE') {
      return { summary: null, summarySource: null, summaryStatus: row.status, changes: null };
    }
    if (row.source === 'LLM') {
      return { summary: row.text, summarySource: 'LLM', summaryStatus: 'DONE', changes: null };
    }
    const { text } = this.d.summaryText.write({
      kinds: row.kinds,
      before: this.listingOf(row.beforeStateId, listings),
      after: this.listingOf(row.afterStateId, listings),
    });
    return { summary: text, summarySource: 'CODE', summaryStatus: 'DONE', changes: row.kinds };
  }

  /** The listings a code summary names. */
  private codeStateIds(rows: ChangeSummaryRecord[]): (number | null)[] {
    return rows
      .filter((row) => row.source === 'RULE' && row.status === 'DONE')
      .flatMap((row) => [row.beforeStateId, row.afterStateId]);
  }

  /** The oldest start of a poll still kept. */
  private keptSince(): Date {
    return this.days.before({ time: this.d.clock.now(), days: this.p.retentionDays });
  }

  /** The listings of the given states, in one read; none when no state is named. */
  private async findListings(stateIds: (number | null)[]): Promise<Map<number, Listing>> {
    const ids = [...new Set(stateIds.filter((id) => id !== null))];
    if (ids.length === 0) {
      return new Map();
    }
    const states = await this.d.states.find({ where: { id: { in: ids } } });
    return new Map(states.map((state) => [state.id, state.listing]));
  }

  private listingOf(stateId: number | null, listings: Map<number, Listing>): Listing | null {
    return stateId === null ? null : (listings.get(stateId) ?? null);
  }

  /** The parsed price is compared; the text only when the price could not be read. */
  private priceKey(price: Listing['price'] | null): string {
    if (price === null) {
      return 'not listed';
    }
    return JSON.stringify(price.amount === null ? [price.text] : [price.amount, price.currency, price.period]);
  }
}
