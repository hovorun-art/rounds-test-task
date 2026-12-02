import type { Listing, PricePoint, Snapshot } from '@competitor-pulse/contracts';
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
  LastPollsSnapshotServiceRequest,
  LastPollsSnapshotServiceResponse,
  ListSnapshotServiceRequest,
  ListSnapshotServiceResponse,
  PricesSnapshotServiceRequest,
  PricesSnapshotServiceResponse,
  SnapshotService,
} from '../../domain/snapshot/snapshot-service.js';

export interface SnapshotServiceImplDeps {
  competitors: CompetitorRepository;
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
}

const PAGE_SIZE = 100;

export class SnapshotServiceImpl implements SnapshotService {
  constructor(private readonly d: SnapshotServiceImplDeps) {}

  async list(req: ListSnapshotServiceRequest): Promise<ListSnapshotServiceResponse> {
    await this.requireTracked(req.competitorId);
    const polls = await this.d.snapshots.find({
      where: {
        competitorId: req.competitorId,
        status: 'POLLED',
        ...(req.before && { fetchedAt: { lt: req.before } }),
        ...(req.changed && { changed: true }),
      },
      order: { by: 'fetchedAt', direction: 'desc' },
      limit: PAGE_SIZE,
    });
    const changed = polls.filter((poll) => poll.changed);
    const beforePage = await this.findBeforeChanged(req.competitorId, changed.at(-1));
    const previous = new Map(changed.map((poll, index) => [poll.id, changed[index + 1] ?? beforePage]));
    const listings = await this.findListings([...polls, ...(beforePage === null ? [] : [beforePage])]);
    return polls.map((poll): Snapshot => {
      const before = previous.get(poll.id) ?? null;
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
        summary: null,
        summaryStatus: null,
        changes: null,
      };
    });
  }

  /** A price changes only on a changed poll, so the first poll and the changed ones are enough. */
  async prices(req: PricesSnapshotServiceRequest): Promise<PricesSnapshotServiceResponse> {
    await this.requireTracked(req.competitorId);
    const first = await this.findFirst(req.competitorId);
    const changed = await this.findChanged(req.competitorId, 'asc');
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
    const last = await this.findLast(competitorId);
    const changed = await this.findChanged(competitorId, 'desc');
    const first = await this.findFirst(competitorId);
    const history = first === null ? changed : [...changed, first];

    const lastKnown = last?.outcome === 'FAILED' ? await this.findPrevious(competitorId) : last;
    const notListedFrom =
      lastKnown?.outcome === 'NOT_LISTED' ? history.find((poll) => poll.outcome === 'NOT_LISTED')! : null;
    const lastListed = notListedFrom === null ? lastKnown : await this.findPrevious(competitorId, notListedFrom.id);
    const listedHistory = history.filter((poll) => poll.outcome === 'LISTED');
    const listings = await this.findListings(lastListed === null ? listedHistory : [...listedHistory, lastListed]);

    const listing = lastListed && this.listingOf(lastListed, listings);
    const since = (key: (listing: Listing) => string | null) => {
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
        title: since((value) => value.title),
        tagline: since((value) => value.tagline),
        description: since((value) => value.description),
        price: since((value) => this.priceKey(value.price)),
      },
      lastPoll: last && { fetchedAt: last.fetchedAt!.toISOString(), outcome: last.outcome!, failure: last.failure },
      notListed: notListedFrom && {
        since: notListedFrom.fetchedAt!.toISOString(),
        polls: await this.d.snapshots.count({
          where: { competitorId, status: 'POLLED', outcome: 'NOT_LISTED', id: { gte: notListedFrom.id } },
        }),
      },
    };
  }

  async lastPolls(req: LastPollsSnapshotServiceRequest): Promise<LastPollsSnapshotServiceResponse> {
    if (req.competitorIds.length === 0) {
      return [];
    }
    const polls = await this.d.snapshots.find({
      where: { competitorId: { in: req.competitorIds }, status: 'POLLED' },
      newestPerCompetitor: true,
    });
    return polls.map((poll) => ({
      competitorId: poll.competitorId,
      lastPoll: { fetchedAt: poll.fetchedAt!.toISOString(), outcome: poll.outcome!, failure: poll.failure },
    }));
  }

  /** The newest finished poll of the competitor, failed ones included. */
  private async findLast(competitorId: string): Promise<SnapshotRecord | null> {
    const [last] = await this.d.snapshots.find({
      where: { competitorId, status: 'POLLED' },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return last ?? null;
  }

  /** The first finished poll of the competitor that is not FAILED. */
  private async findFirst(competitorId: string): Promise<SnapshotRecord | null> {
    const [first] = await this.d.snapshots.find({
      where: { ...COMPARABLE_POLL, competitorId },
      order: { by: 'id', direction: 'asc' },
      limit: 1,
    });
    return first ?? null;
  }

  /** The last finished poll of the competitor that is not FAILED, before the given poll; left out, the newest. */
  private async findPrevious(competitorId: string, beforeId?: bigint): Promise<SnapshotRecord | null> {
    const [previous] = await this.d.snapshots.find({
      where: {
        ...COMPARABLE_POLL,
        competitorId,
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
  private async findBeforeChanged(competitorId: string, changed?: SnapshotRecord): Promise<SnapshotRecord | null> {
    if (changed === undefined) {
      return null;
    }
    const [before] = await this.d.snapshots.find({
      where: { competitorId, status: 'POLLED', changed: true, id: { lt: changed.id } },
      order: { by: 'id', direction: 'desc' },
      limit: 1,
    });
    return before ?? (await this.findFirst(competitorId));
  }

  private findChanged(competitorId: string, direction: 'asc' | 'desc'): Promise<SnapshotRecord[]> {
    return this.d.snapshots.find({
      where: { competitorId, status: 'POLLED', changed: true },
      order: { by: 'fetchedAt', direction },
    });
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
