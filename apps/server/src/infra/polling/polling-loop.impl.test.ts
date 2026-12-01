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
const aFinishedPoll = (competitorId: string, startedSecondsBefore: number): SnapshotRecord => ({
  ...aPollInProgress(competitorId, startedSecondsBefore),
  status: 'POLLED',
  fetchedAt: new Date(START - startedSecondsBefore * 1000 + 5000),
  outcome: 'LISTED',
  changed: false,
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
      {
        competitors,
        snapshots,
        poll,
        clock,
        sleeper: new FakeSleeper(clock),
        logger,
      },
      {
        intervalSeconds: 900,
        requestsPerSecond: 4,
        deadlineSeconds: 60,
        stuckMarginSeconds: 30,
      },
    );
  });

  /**
   * The polls one tick reads, in its order: the stuck ones, the ones in progress, the ones started within the
   * interval, then the newest poll of each competitor left (one list per competitor, empty when never polled).
   */
  const stubReads = (reads: {
    stuck?: SnapshotRecord[];
    inProgress?: SnapshotRecord[];
    startedWithinInterval?: SnapshotRecord[];
    newest?: SnapshotRecord[][];
  }) => {
    snapshots.find
      .mockResolvedValueOnce(reads.stuck ?? [])
      .mockResolvedValueOnce(reads.inProgress ?? [])
      .mockResolvedValueOnce(reads.startedWithinInterval ?? []);
    (reads.newest ?? []).forEach((newest) => snapshots.find.mockResolvedValueOnce(newest));
  };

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
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ newest: [[]] });
    const polled = recordPolls(1);

    await loop.tick();

    expect(polled).toEqual([{ id: 'acme-crm', at: 0 }]);
    expect(snapshots.find).toHaveBeenNthCalledWith(4, {
      where: { competitorId: 'acme-crm' },
      order: { by: 'createdAt', direction: 'desc' },
      limit: 1,
    });
  });

  it('does not poll a competitor polled within the interval', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ startedWithinInterval: [aFinishedPoll('acme-crm', 899)] });

    await loop.tick();

    expect(poll.poll).not.toHaveBeenCalled();
    expect(snapshots.find).toHaveBeenNthCalledWith(3, {
      where: { createdAt: { gt: new Date(START - 900_000) } },
    });
  });

  it('polls a competitor again after the interval', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ newest: [[aFinishedPoll('acme-crm', 901)]] });
    const polled = recordPolls(1);

    await loop.tick();

    expect(polled).toEqual([{ id: 'acme-crm', at: 0 }]);
  });

  it('polls a competitor whose last poll started exactly one interval ago', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ newest: [[aFinishedPoll('acme-crm', 900)]] });
    const polled = recordPolls(1);

    await loop.tick();

    expect(polled).toEqual([{ id: 'acme-crm', at: 0 }]);
  });

  it('does not poll a competitor with a poll in progress', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ inProgress: [aPollInProgress('acme-crm', 5000)] });

    await loop.tick();

    expect(poll.poll).not.toHaveBeenCalled();
    expect(snapshots.find).toHaveBeenNthCalledWith(2, { where: { status: 'POLLING' } });
  });

  it('polls the never polled first, then the longest waiting', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
    stubReads({ newest: [[aFinishedPoll('acme-crm', 1000)], [aFinishedPoll('orbit-hr', 5000)], []] });
    const polled = recordPolls(3);

    await loop.tick();

    expect(polled).toEqual([
      { id: 'north-analytics', at: 0 },
      { id: 'orbit-hr', at: 250 },
      { id: 'acme-crm', at: 500 },
    ]);
  });

  it('spaces requests by the rate', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
    stubReads({ newest: [[], [], []] });
    const polled = recordPolls(3);

    await loop.tick();

    expect(polled).toEqual([
      { id: 'acme-crm', at: 0 },
      { id: 'orbit-hr', at: 250 },
      { id: 'north-analytics', at: 500 },
    ]);
  });

  it('sends no request for the Retry-After of a 429', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
    stubReads({ newest: [[], []] });
    const requests: { id: string; at: number }[] = [];
    poll.poll.mockImplementationOnce(async (req) => {
      requests.push({ id: req.competitorId, at: clock.ms - START });
      await req.onRateLimited({ retryAfterSeconds: 5 });
    });
    poll.poll.mockImplementationOnce(async (req) => {
      requests.push({ id: req.competitorId, at: clock.ms - START });
    });

    await loop.tick();

    // the retry of acme-crm takes the slot at 5000 ms, the next request follows 250 ms later
    expect(requests).toEqual([
      { id: 'acme-crm', at: 0 },
      { id: 'orbit-hr', at: 5250 },
    ]);
  });

  it('lets the retry of a 429 go once its Retry-After has passed', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ newest: [[]] });
    let retryMayGoAt = 0;
    poll.poll.mockImplementationOnce(async (req) => {
      await req.onRateLimited({ retryAfterSeconds: 5 });
      retryMayGoAt = clock.ms - START;
    });

    await loop.tick();

    expect(retryMayGoAt).toBe(5000);
  });

  it('keeps the longer pause when a second 429 asks for a shorter one', async () => {
    const sleeper = mockDeep<Sleeper>();
    const advanceClock = async (req: { ms: number }) => {
      await Promise.resolve();
      clock.ms += req.ms;
    };
    sleeper.sleep
      .mockImplementationOnce(advanceClock)
      .mockImplementationOnce(advanceClock)
      .mockImplementationOnce(advanceClock);
    loop = new PollingLoopImpl(
      { competitors, snapshots, poll, clock, sleeper, logger },
      { intervalSeconds: 900, requestsPerSecond: 4, deadlineSeconds: 60, stuckMarginSeconds: 30 },
    );
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ newest: [[]] });
    poll.poll.mockImplementationOnce(async (req) => {
      await Promise.all([req.onRateLimited({ retryAfterSeconds: 10 }), req.onRateLimited({ retryAfterSeconds: 2 })]);
    });

    await loop.tick();

    expect(sleeper.sleep).toHaveBeenNthCalledWith(2, { ms: 10_000 });
  });

  it('does not let a hanging source hold up other competitors', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
    stubReads({ newest: [[], []] });
    let release: () => void = () => undefined;
    let orbitPolled: () => void = () => undefined;
    const orbitWasPolled = new Promise<void>((resolve) => (orbitPolled = resolve));
    poll.poll.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    poll.poll.mockImplementationOnce(async () => orbitPolled());

    const tick = loop.tick();

    await orbitWasPolled;
    release();
    await tick;
    expect(poll.poll).toHaveBeenCalledTimes(2);
    expect(poll.poll).toHaveBeenNthCalledWith(2, expect.objectContaining({ competitorId: 'orbit-hr' }));
  });

  it('keeps the request spacing from one tick to the next', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm')).mockResolvedValueOnce(tracked('orbit-hr'));
    stubReads({ newest: [[]] });
    stubReads({ newest: [[]] });
    const polled = recordPolls(2);

    await loop.tick();
    await loop.tick();

    expect(polled).toEqual([
      { id: 'acme-crm', at: 0 },
      { id: 'orbit-hr', at: 250 },
    ]);
  });

  it('keeps the pause of a 429 for the next tick', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm')).mockResolvedValueOnce(tracked('orbit-hr'));
    stubReads({ newest: [[]] });
    stubReads({ newest: [[]] });
    poll.poll.mockImplementationOnce(async (req) => {
      void req.onRateLimited({ retryAfterSeconds: 5 });
    });
    const polled = recordPolls(1);

    await loop.tick();
    await loop.tick();

    expect(polled).toEqual([{ id: 'orbit-hr', at: 5250 }]);
  });

  it('finishes a poll left by a crash as interrupted and polls its competitor again', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubReads({ stuck: [aPollInProgress('acme-crm', 91)], newest: [[aFinishedPoll('acme-crm', 1000)]] });
    snapshots.update.mockResolvedValueOnce(1);
    const polled = recordPolls(1);

    await loop.tick();

    expect(snapshots.update).toHaveBeenCalledWith({
      where: { id: 7n, status: 'POLLING' },
      data: {
        status: 'POLLED',
        fetchedAt: new Date(START),
        outcome: 'FAILED',
        failure: 'INTERRUPTED',
        stateId: null,
        changed: false,
      },
    });
    expect(polled.map((p) => p.id)).toEqual(['acme-crm']);
  });

  it('finishes every stuck poll as interrupted', async () => {
    competitors.find.mockResolvedValueOnce([]);
    stubReads({
      stuck: [
        { ...aPollInProgress('acme-crm', 120), id: 7n },
        { ...aPollInProgress('orbit-hr', 90), id: 8n },
      ],
    });
    snapshots.update.mockResolvedValueOnce(1).mockResolvedValueOnce(1);

    await loop.tick();

    expect(snapshots.update).toHaveBeenCalledTimes(2);
    expect(snapshots.update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { id: 7n, status: 'POLLING' } }),
    );
    expect(snapshots.update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ where: { id: 8n, status: 'POLLING' } }),
    );
  });

  it('looks for stuck polls started before the deadline plus the margin', async () => {
    competitors.find.mockResolvedValueOnce([]);
    stubReads({});

    await loop.tick();

    expect(snapshots.find).toHaveBeenNthCalledWith(1, {
      where: { status: 'POLLING', createdAt: { lt: new Date('2026-12-01T09:58:30.000Z') } },
    });
  });

  describe('start and stop', () => {
    const sleeper = mockDeep<Sleeper>();

    beforeEach(() => {
      mockReset(sleeper);
      loop = new PollingLoopImpl(
        { competitors, snapshots, poll, clock, sleeper, logger },
        {
          intervalSeconds: 900,
          requestsPerSecond: 4,
          deadlineSeconds: 60,
          stuckMarginSeconds: 30,
        },
      );
    });

    /** The next sleep of the loop never ends until `release` is called; `reached` resolves when it starts. */
    const holdNextSleep = () => {
      let release: () => void = () => undefined;
      let reached: () => void = () => undefined;
      const sleepStarted = new Promise<void>((resolve) => (reached = resolve));
      sleeper.sleep.mockImplementationOnce(() => {
        reached();
        return new Promise<void>((resolve) => (release = resolve));
      });
      return { sleepStarted, release: () => release() };
    };

    it('ticks again after each sleep until stopped', async () => {
      competitors.find.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      stubReads({});
      stubReads({});
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      first.release();
      await second.sleepStarted;
      const stopping = loop.stop();
      second.release();
      await stopping;

      expect(competitors.find).toHaveBeenCalledTimes(2);
      expect(sleeper.sleep).toHaveBeenNthCalledWith(1, { ms: 1000 });
    });

    it('logs a tick that throws and keeps ticking', async () => {
      competitors.find.mockRejectedValueOnce(new Error('database down')).mockResolvedValueOnce([]);
      snapshots.find.mockResolvedValueOnce([]);
      stubReads({});
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      first.release();
      await second.sleepStarted;
      const stopping = loop.stop();
      second.release();
      await stopping;

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith({
        message: 'Polling tick failed',
        details: { error: 'Error: database down' },
      });
      expect(competitors.find).toHaveBeenCalledTimes(2);
    });

    it('starts no more polls once stopped, and lets the started ones finish', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubReads({ newest: [[], []] });
      poll.poll.mockResolvedValueOnce(undefined);
      const spacing = holdNextSleep();

      loop.start();
      await spacing.sleepStarted;
      const stopping = loop.stop();
      clock.ms += 250;
      spacing.release();
      await stopping;

      expect(poll.poll).toHaveBeenCalledTimes(1);
      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('waits for the running tick when stopped and starts no other tick', async () => {
      const events: string[] = [];
      let finishPoll: () => void = () => undefined;
      let pollStarted: () => void = () => undefined;
      const pollWasStarted = new Promise<void>((resolve) => (pollStarted = resolve));
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubReads({ newest: [[]] });
      poll.poll.mockImplementationOnce(async () => {
        pollStarted();
        await new Promise<void>((resolve) => (finishPoll = resolve));
        events.push('poll finished');
      });
      sleeper.sleep.mockResolvedValueOnce(undefined);

      loop.start();
      await pollWasStarted;
      const stopping = loop.stop();
      finishPoll();
      await stopping;
      events.push('stopped');

      expect(events).toEqual(['poll finished', 'stopped']);
      expect(competitors.find).toHaveBeenCalledTimes(1);
    });
  });
});
