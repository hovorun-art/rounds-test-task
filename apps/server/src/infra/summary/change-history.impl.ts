import type { Listing } from '@competitor-pulse/contracts';
import { UtcDaysImpl } from '@competitor-pulse/kernel';
import type { ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import {
  COMPARABLE_POLL,
  type SnapshotRecord,
  type SnapshotRepository,
} from '../../domain/snapshot/snapshot-repository.js';
import type {
  ChangeContext,
  ChangeHistory,
  ReadChangeHistoryRequest,
  ReadChangeHistoryResponse,
} from '../../domain/summary/change-history.js';

export interface ChangeHistoryImplDeps {
  snapshots: SnapshotRepository;
  states: ListingStateRepository;
}

export interface ChangeHistoryImplParams {
  /** The days of polls kept: a change is compared only with polls started that many days before it or later. */
  retentionDays: number;
}

type Change = ReadChangeHistoryRequest['changes'][number];

/** The changed polls read per competitor; older changes are not earlier values for the classifier. */
const CHANGE_WINDOW = 50;

/**
 * Reads for all the changes: the last changed polls before each change plus each competitor's first poll, then
 * the states those polls had. An unchanged poll has the state of the change before it, so these polls carry every
 * distinct state, the previous poll and the last listed one. Each change gets its own window, whatever the
 * distance to the other changes of its competitor. Only polls within the retention before the change are read: the
 * older ones were deleted, and a value seen only in them counts as new.
 */
export class ChangeHistoryImpl implements ChangeHistory {
  private readonly days = new UtcDaysImpl();
  constructor(
    private readonly d: ChangeHistoryImplDeps,
    private readonly p: ChangeHistoryImplParams,
  ) {}

  async read(req: ReadChangeHistoryRequest): Promise<ReadChangeHistoryResponse> {
    const competitorIds = [...new Set(req.changes.map((change) => change.snapshot.competitorId))];
    const oldestStart = Math.min(...req.changes.map((change) => change.snapshot.createdAt.getTime()));
    const createdAt = { gte: this.days.before({ time: new Date(oldestStart), days: this.p.retentionDays }) };
    const [changed, first] = await Promise.all([
      this.d.snapshots.find({
        where: {
          ...COMPARABLE_POLL,
          changed: true,
          createdAt,
          anchors: req.changes.map(({ snapshot }) => ({ competitorId: snapshot.competitorId, idLt: snapshot.id })),
        },
        newestPerCompetitor: true,
        limit: CHANGE_WINDOW,
      }),
      this.d.snapshots.find({
        where: { ...COMPARABLE_POLL, competitorId: { in: competitorIds }, createdAt },
        newestPerCompetitor: true,
        limit: 1,
        direction: 'asc',
      }),
    ]);
    const changedOf = Map.groupBy([...new Map(changed.map((poll) => [poll.id, poll])).values()], (poll) => poll.competitorId);
    const firstOf = new Map(first.map((poll) => [poll.competitorId, poll]));
    const before = new Map(
      req.changes.map(({ snapshot }) => {
        const window = (changedOf.get(snapshot.competitorId) ?? [])
          .filter((poll) => poll.id < snapshot.id)
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(-CHANGE_WINDOW);
        const firstPoll = firstOf.get(snapshot.competitorId);
        const polls = firstPoll && firstPoll.id < snapshot.id && !window.some((poll) => poll.id === firstPoll.id) ? [firstPoll, ...window] : window;
        return [snapshot.id, polls];
      }),
    );

    const stateIds = new Set([
      ...req.changes.flatMap((change) => (change.stateId === null ? [] : [change.stateId])),
      ...[...before.values()].flat().flatMap((poll) => (poll.stateId === null ? [] : [poll.stateId])),
    ]);
    const states = await this.d.states.find({ where: { id: { in: [...stateIds] } } });
    const listings = new Map(states.map((state) => [state.id, state.listing]));
    const listingOf = (stateId: number | null | undefined) => (stateId == null ? null : (listings.get(stateId) ?? null));

    return new Map(
      req.changes.map((change) => [change.snapshot.id, this.contextOf(change, before.get(change.snapshot.id)!, listingOf)]),
    );
  }

  private contextOf(
    change: Change,
    before: SnapshotRecord[],
    listingOf: (stateId: number | null | undefined) => Listing | null,
  ): ChangeContext {
    const previous = before.at(-1);
    const listed = before.filter((poll) => poll.outcome === 'LISTED');
    const lastListed = listingOf(listed.at(-1)?.stateId);
    const returned = previous?.outcome === 'NOT_LISTED';
    const listing = listingOf(change.stateId);
    return {
      listing,
      before: returned ? lastListed : listingOf(previous?.stateId),
      classify: {
        listing,
        previous: previous ? { outcome: returned ? 'NOT_LISTED' : 'LISTED', listing: listingOf(previous.stateId) } : null,
        lastListed,
        earlier: [...new Set(listed.map((poll) => poll.stateId))].map((stateId) => listingOf(stateId)!),
      },
    };
  }
}
