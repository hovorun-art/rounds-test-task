import type { Listing, PricePoint, Snapshot } from '@competitor-pulse/contracts';
import { CompetitorNotTrackedError } from '../../domain/competitor/competitor-errors.js';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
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
    const polls = await this.d.snapshots.list({
      competitorId: req.competitorId,
      before: req.before,
      changed: req.changed,
      limit: PAGE_SIZE,
    });
    const previous = new Map<bigint, SnapshotRecord | null>();
    for (const poll of polls.filter((candidate) => candidate.changed)) {
      previous.set(poll.id, await this.d.snapshots.findPrevious({ competitorId: req.competitorId, beforeId: poll.id }));
    }
    const listings = await this.findListings([...polls, ...[...previous.values()].filter((poll) => poll !== null)]);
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
      };
    });
  }

  /** A price changes only on a changed poll, so the first poll and the changed ones are enough. */
  async prices(req: PricesSnapshotServiceRequest): Promise<PricesSnapshotServiceResponse> {
    await this.requireTracked(req.competitorId);
    const first = await this.d.snapshots.findFirst({ competitorId: req.competitorId });
    const changed = await this.d.snapshots.list({ competitorId: req.competitorId, changed: true, order: 'OLDEST' });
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
    const last = (await this.d.snapshots.findLast({ competitorIds: [competitorId] }))[0] ?? null;
    const changed = await this.d.snapshots.list({ competitorId, changed: true });
    const first = await this.d.snapshots.findFirst({ competitorId });
    const history = first === null ? changed : [...changed, first];

    const lastKnown = last?.outcome === 'FAILED' ? await this.d.snapshots.findPrevious({ competitorId }) : last;
    const notListedFrom =
      lastKnown?.outcome === 'NOT_LISTED' ? history.find((poll) => poll.outcome === 'NOT_LISTED')! : null;
    const lastListed =
      notListedFrom === null
        ? lastKnown
        : await this.d.snapshots.findPrevious({ competitorId, beforeId: notListedFrom.id });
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
        polls: await this.d.snapshots.countNotListed({ competitorId, fromId: notListedFrom.id }),
      },
    };
  }

  async lastPolls(req: LastPollsSnapshotServiceRequest): Promise<LastPollsSnapshotServiceResponse> {
    const polls = await this.d.snapshots.findLast({ competitorIds: req.competitorIds });
    return polls.map((poll) => ({
      competitorId: poll.competitorId,
      lastPoll: { fetchedAt: poll.fetchedAt!.toISOString(), outcome: poll.outcome!, failure: poll.failure },
    }));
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
