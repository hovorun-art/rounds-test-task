import type { Listing } from '@competitor-pulse/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { ChangeHistoryImpl } from './change-history.impl.js';

const AT = new Date('2026-12-02T09:00:00.000Z');
const RETENTION_DAYS = 90;
/** The oldest start of a poll the change at `AT` is compared with. */
const KEPT_SINCE = new Date('2026-09-03T09:00:00.000Z');

const aListing = (title: string): Listing => ({
  title,
  tagline: null,
  description: null,
  price: { text: null, amount: null, currency: null, period: null },
});
const aState = (id: number, title: string) => ({ id, competitorId: 'any', hash: `h${id}`, listing: aListing(title) });

const aPoll = (fields: Partial<SnapshotRecord>): SnapshotRecord => ({
  id: 10n,
  competitorId: 'acme-crm',
  status: 'POLLED',
  createdAt: AT,
  fetchedAt: AT,
  outcome: 'LISTED',
  failure: null,
  stateId: 1,
  changed: false,
  ...fields,
});

describe('ChangeHistoryImpl', () => {
  const snapshots = mockDeep<SnapshotRepository>();
  const states = mockDeep<ListingStateRepository>();
  let history: ChangeHistoryImpl;

  beforeEach(() => {
    mockReset(snapshots);
    mockReset(states);
    history = new ChangeHistoryImpl({ snapshots, states }, { retentionDays: RETENTION_DAYS });
  });

  it('compares a change with the poll before it and counts the listed polls before as earlier', async () => {
    const change = aPoll({ id: 10n, stateId: 2, changed: true });
    snapshots.find.mockResolvedValueOnce([aPoll({ id: 9n, stateId: 1 })]).mockResolvedValueOnce([aPoll({ id: 8n, stateId: 1 })]);
    states.find.mockResolvedValueOnce([aState(1, 'Acme'), aState(2, 'Acme CRM')]);

    const result = await history.read({ changes: [{ snapshot: change, stateId: 2 }] });

    expect(result.get(10n)).toEqual({
      listing: aListing('Acme CRM'),
      before: aListing('Acme'),
      classify: { listing: aListing('Acme CRM'), before: aListing('Acme'), returned: false },
    });
  });

  it('compares a return from a delisting with the last listing before it', async () => {
    const change = aPoll({ id: 10n, stateId: 2, changed: true });
    snapshots.find
      .mockResolvedValueOnce([aPoll({ id: 9n, outcome: 'NOT_LISTED', stateId: null })])
      .mockResolvedValueOnce([aPoll({ id: 8n, stateId: 1 })]);
    states.find.mockResolvedValueOnce([aState(1, 'Acme'), aState(2, 'Acme CRM')]);

    const result = await history.read({ changes: [{ snapshot: change, stateId: 2 }] });

    expect(result.get(10n)).toMatchObject({
      before: aListing('Acme'),
      classify: { before: aListing('Acme'), returned: true },
    });
  });

  it('reads a delisting as a change with no listing', async () => {
    const change = aPoll({ id: 10n, outcome: 'NOT_LISTED', stateId: null, changed: true });
    snapshots.find.mockResolvedValueOnce([aPoll({ id: 9n, stateId: 1 })]).mockResolvedValueOnce([]);
    states.find.mockResolvedValueOnce([aState(1, 'Acme')]);

    const result = await history.read({ changes: [{ snapshot: change, stateId: null }] });

    expect(result.get(10n)).toMatchObject({ listing: null, classify: { listing: null, before: aListing('Acme') } });
  });

  it('uses the state it is given for a poll that does not carry it yet', async () => {
    const change = aPoll({ id: 10n, status: 'POLLING', outcome: null, stateId: null });
    snapshots.find.mockResolvedValueOnce([aPoll({ id: 9n, stateId: 1 })]).mockResolvedValueOnce([]);
    states.find.mockResolvedValueOnce([aState(1, 'Acme'), aState(2, 'Acme CRM')]);

    const result = await history.read({ changes: [{ snapshot: change, stateId: 2 }] });

    expect(result.get(10n)).toMatchObject({ listing: aListing('Acme CRM') });
  });

  it('keeps each competitor\'s polls apart and reads for all changes at once', async () => {
    const [acme, orbit] = [aPoll({ id: 10n, stateId: 2 }), aPoll({ id: 11n, competitorId: 'orbit-hr', stateId: 4 })];
    snapshots.find
      .mockResolvedValueOnce([aPoll({ id: 9n, competitorId: 'orbit-hr', stateId: 3 }), acme, orbit])
      .mockResolvedValueOnce([aPoll({ id: 8n, stateId: 1 })]);
    states.find.mockResolvedValueOnce([aState(1, 'Acme'), aState(2, 'Acme CRM'), aState(3, 'Orbit'), aState(4, 'Orbit HR')]);

    const result = await history.read({
      changes: [
        { snapshot: acme, stateId: 2 },
        { snapshot: orbit, stateId: 4 },
      ],
    });

    expect(result.get(11n)).toMatchObject({ before: aListing('Orbit'), classify: { before: aListing('Orbit') } });
    expect(snapshots.find).toHaveBeenCalledTimes(2);
    expect(states.find).toHaveBeenCalledTimes(1);
  });

  it('reads the last 50 changes before each change and the first poll of every competitor', async () => {
    snapshots.find.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    states.find.mockResolvedValueOnce([]);

    await history.read({ changes: [{ snapshot: aPoll({}), stateId: 1 }, { snapshot: aPoll({ id: 11n, competitorId: 'orbit-hr' }), stateId: 1 }] });

    const polled = { status: 'POLLED', outcome: { not: 'FAILED' } };
    expect(snapshots.find).toHaveBeenCalledTimes(2);
    expect(snapshots.find).toHaveBeenCalledWith({
      where: {
        ...polled,
        changed: true,
        createdAt: { gte: KEPT_SINCE },
        anchors: [
          { competitorId: 'acme-crm', idLt: 10n },
          { competitorId: 'orbit-hr', idLt: 11n },
        ],
      },
      newestPerCompetitor: true,
      limit: 50,
    });
    expect(snapshots.find).toHaveBeenCalledWith({
      where: { ...polled, competitorId: { in: ['acme-crm', 'orbit-hr'] }, createdAt: { gte: KEPT_SINCE } },
      newestPerCompetitor: true,
      limit: 1,
      direction: 'asc',
    });
  });

  it('gives an old change its own previous poll when a fresh change of the competitor is far newer', async () => {
    const [old, fresh] = [aPoll({ id: 10n, stateId: 2, changed: true }), aPoll({ id: 900n, stateId: 3, changed: true })];
    snapshots.find
      .mockResolvedValueOnce([aPoll({ id: 5n, stateId: 1, changed: true }), aPoll({ id: 899n, stateId: 2, changed: true })])
      .mockResolvedValueOnce([aPoll({ id: 1n, stateId: 1 })]);
    states.find.mockResolvedValueOnce([aState(1, 'Acme'), aState(2, 'Acme CRM'), aState(3, 'Acme Cloud')]);

    const result = await history.read({
      changes: [
        { snapshot: old, stateId: 2 },
        { snapshot: fresh, stateId: 3 },
      ],
    });

    expect(result.get(10n)).toMatchObject({ before: aListing('Acme'), classify: { before: aListing('Acme') } });
  });

  it('reads back from the oldest change by the retention', async () => {
    const [old, fresh] = [aPoll({ id: 10n, changed: true }), aPoll({ id: 11n, createdAt: new Date('2026-12-03T09:00:00.000Z'), changed: true })];
    snapshots.find.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    states.find.mockResolvedValueOnce([]);

    await history.read({ changes: [{ snapshot: fresh, stateId: 1 }, { snapshot: old, stateId: 1 }] });

    expect(snapshots.find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ createdAt: { gte: KEPT_SINCE } }) }));
  });

});
