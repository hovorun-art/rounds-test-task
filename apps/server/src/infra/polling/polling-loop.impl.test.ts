import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { CompetitorPoll, PollCompetitorPollRequest } from '../../domain/polling/competitor-poll.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { PollingLoopImpl } from './polling-loop.impl.js';

const START = new Date('2026-12-01T10:00:00.000Z').getTime();

/** Time passes only when something sleeps. */
class FakeClock implements Clock {
  now = () => new Date(this.ms);
  ms = START;
}

class FakeSleeper implements Sleeper {
  constructor(private readonly clock: FakeClock) {}
  async sleep(req: { ms: number }) {
    this.clock.ms += req.ms;
  }
}

const tracked = (...ids: string[]) => ids.map((id) => ({ id, createdAt: new Date(START) }));
const startedSecondsAgo = (competitorId: string, seconds: number) => ({
  competitorId,
  startedAt: new Date(START - seconds * 1000),
});
const aPollInProgress = (competitorId: string, startedSecondsBefore: number): SnapshotRecord => ({
  id: 7n,
  competitorId,
  status: 'POLLING',
  createdAt: new Date(START - startedSecondsBefore * 1000),
  fetchedAt: null,
  outcome: null,
  failure: null,
  stateId: null,
  changed: null,
});

describe('PollingLoopImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  const snapshots = mockDeep<SnapshotRepository>();
  const poll = mockDeep<CompetitorPoll>();
  const logger = mockDeep<Logger>();
  let clock: FakeClock;
  let loop: PollingLoopImpl;

  beforeEach(() => {
    [competitors, snapshots, poll, logger].forEach((mock) => mockReset(mock));
    clock = new FakeClock();
    loop = new PollingLoopImpl(
      { competitors, snapshots, poll, clock, sleeper: new FakeSleeper(clock), logger },
      { intervalSeconds: 900, requestsPerSecond: 4, deadlineSeconds: 60, stuckMarginSeconds: 30 },
    );
    snapshots.findPolling.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  });

  /** The competitor ids the loop asked to poll, in order, and the time (ms after the start) of each. */
  const recordPolls = (count: number) => {
    const polled: { id: string; at: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      poll.poll.mockImplementationOnce(async (req: PollCompetitorPollRequest) => {
        polled.push({ id: req.competitorId, at: clock.ms - START });
      });
    }
    return polled;
  };

  it('polls a competitor that was never polled', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm'));
    snapshots.findLatestStarts.mockResolvedValueOnce([]);
    const polled = recordPolls(1);

    await loop.tick();

    expect(polled).toEqual([{ id: 'acme-crm', at: 0 }]);
  });

  it('does not poll a competitor polled within the interval', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm'));
    snapshots.findLatestStarts.mockResolvedValueOnce([startedSecondsAgo('acme-crm', 899)]);

    await loop.tick();

    expect(poll.poll).not.toHaveBeenCalled();
  });

  it('polls a competitor again after the interval', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm'));
    snapshots.findLatestStarts.mockResolvedValueOnce([startedSecondsAgo('acme-crm', 901)]);
    const polled = recordPolls(1);

    await loop.tick();

    expect(polled.map((p) => p.id)).toEqual(['acme-crm']);
  });

  it('does not poll a competitor with a poll in progress', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm'));
    snapshots.findLatestStarts.mockResolvedValueOnce([startedSecondsAgo('acme-crm', 5000)]);
    snapshots.findPolling.mockReset();
    snapshots.findPolling.mockResolvedValueOnce([]).mockResolvedValueOnce([aPollInProgress('acme-crm', 5000)]);

    await loop.tick();

    expect(poll.poll).not.toHaveBeenCalled();
  });

  it('polls the never polled first, then the longest waiting', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
    snapshots.findLatestStarts.mockResolvedValueOnce([
      startedSecondsAgo('acme-crm', 1000),
      startedSecondsAgo('orbit-hr', 5000),
    ]);
    const polled = recordPolls(3);

    await loop.tick();

    expect(polled.map((p) => p.id)).toEqual(['north-analytics', 'orbit-hr', 'acme-crm']);
  });

  it('spaces requests by the rate', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
    snapshots.findLatestStarts.mockResolvedValueOnce([]);
    const polled = recordPolls(3);

    await loop.tick();

    expect(polled.map((p) => p.at)).toEqual([0, 250, 500]);
  });

  it('sends no request for the Retry-After of a 429, and asks again after it', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
    snapshots.findLatestStarts.mockResolvedValueOnce([]);
    const requests: { id: string; at: number }[] = [];
    poll.poll.mockImplementationOnce(async (req) => {
      requests.push({ id: req.competitorId, at: clock.ms - START });
      await req.onRateLimited({ retryAfterSeconds: 5 });
      requests.push({ id: req.competitorId, at: clock.ms - START });
    });
    poll.poll.mockImplementationOnce(async (req) => {
      requests.push({ id: req.competitorId, at: clock.ms - START });
    });

    await loop.tick();

    expect(requests.filter((r) => r.id === 'orbit-hr').every((r) => r.at >= 5000)).toBe(true);
    expect(requests.filter((r) => r.id === 'acme-crm').map((r) => r.at >= 5000)).toEqual([false, true]);
  });

  it('does not let a hanging source hold up other competitors', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
    snapshots.findLatestStarts.mockResolvedValueOnce([]);
    let release: () => void = () => undefined;
    poll.poll.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const polled = recordPolls(1);

    const tick = loop.tick();
    await new Promise((resolve) => setImmediate(resolve));

    expect(polled.map((p) => p.id)).toEqual(['orbit-hr']);
    release();
    await tick;
  });

  it('finishes a poll left by a crash as interrupted and polls its competitor again', async () => {
    competitors.list.mockResolvedValueOnce(tracked('acme-crm'));
    snapshots.findPolling.mockReset();
    snapshots.findPolling.mockResolvedValueOnce([aPollInProgress('acme-crm', 91)]).mockResolvedValueOnce([]);
    snapshots.findLatestStarts.mockResolvedValueOnce([startedSecondsAgo('acme-crm', 1000)]);
    const polled = recordPolls(1);

    await loop.tick();

    expect(snapshots.findPolling).toHaveBeenNthCalledWith(1, { startedBefore: new Date(START - 90_000) });
    expect(snapshots.finish).toHaveBeenCalledWith({
      id: 7n,
      fetchedAt: new Date(START),
      outcome: 'FAILED',
      failure: 'INTERRUPTED',
      stateId: null,
      changed: false,
    });
    expect(polled.map((p) => p.id)).toEqual(['acme-crm']);
  });
});
