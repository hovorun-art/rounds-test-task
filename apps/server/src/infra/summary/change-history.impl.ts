import type { Listing } from '@competitor-pulse/contracts';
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

type Change = ReadChangeHistoryRequest['changes'][number];

/** Two reads for all the changes: the polls of their competitors, then the states those polls had. */
export class ChangeHistoryImpl implements ChangeHistory {
  constructor(private readonly d: ChangeHistoryImplDeps) {}

  async read(req: ReadChangeHistoryRequest): Promise<ReadChangeHistoryResponse> {
    const competitorIds = [...new Set(req.changes.map((change) => change.snapshot.competitorId))];
    const polls = await this.d.snapshots.find({ where: { ...COMPARABLE_POLL, competitorId: { in: competitorIds } } });
    const pollsOf = Map.groupBy(polls, (poll) => poll.competitorId);
    const before = new Map(
      req.changes.map((change) => [
        change.snapshot.id,
        (pollsOf.get(change.snapshot.competitorId) ?? []).filter((poll) => poll.id < change.snapshot.id),
      ]),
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
