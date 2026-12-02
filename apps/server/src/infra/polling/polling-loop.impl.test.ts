import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { CompetitorPoll } from '../../domain/polling/competitor-poll.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { WaitingRateLimiter } from '../rate/rate-limiter.js';
import { PollingLoopImpl, type PollingLoopImplParams } from './polling-loop.impl.js';

const NOW = new Date('2026-12-01T10:00:00.000Z');

const tracked = (...ids: string[]) => ids.map((id) => ({ id, createdAt: NOW }));
const aPollInProgress = (competitorId: string, startedSecondsBefore: number): SnapshotRecord => ({
  id: 7n,
  competitorId,
  status: 'POLLING',
  createdAt: new Date(NOW.getTime() - startedSecondsBefore * 1000),
  fetchedAt: null,
  outcome: null,
  failure: null,
  stateId: null,
  changed: null,
});
const aFinishedPoll = (competitorId: string, startedSecondsBefore: number): SnapshotRecord => ({
  ...aPollInProgress(competitorId, startedSecondsBefore),
  status: 'POLLED',
  fetchedAt: new Date(NOW.getTime() - startedSecondsBefore * 1000 + 5000),
  outcome: 'LISTED',
  changed: false,
});

describe('PollingLoopImpl', () => {
  const competitors = mockDeep<CompetitorRepository>();
  const snapshots = mockDeep<SnapshotRepository>();
  const poll = mockDeep<CompetitorPoll>();
  const limiter = mockDeep<WaitingRateLimiter>();
  const sleeper = mockDeep<Sleeper>();
  const logger = mockDeep<Logger>();
  let nowMs = NOW.getTime();
  const clock: Clock = { now: () => new Date(nowMs) };
  const params: PollingLoopImplParams = {
    intervalSeconds: 900,
    deadlineSeconds: 60,
    stuckMarginSeconds: 30,
    instanceIndex: 0,
    instanceCount: 1,
    maxInFlight: 50,
    refreshSeconds: 60,
    reportSeconds: 60,
    requestsPerSecond: 4,
  };
  let loop: PollingLoopImpl;

  const aLoop = (overrides: Partial<PollingLoopImplParams> = {}) =>
    new PollingLoopImpl({ competitors, snapshots, poll, limiter, clock, sleeper, logger }, { ...params, ...overrides });

  beforeEach(() => {
    [competitors, snapshots, poll, limiter, sleeper, logger].forEach((mock) => mockReset(mock));
    nowMs = NOW.getTime();
    loop = aLoop();
  });

  /** The newest poll of each competitor, as one refresh reads it; a competitor never polled has none. */
  const stubNewest = (...polls: SnapshotRecord[]) => {
    snapshots.find.mockResolvedValueOnce(polls);
  };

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

  /** The next slot of the limiter is never given until `release` is called; `asked` resolves when it is asked for. */
  const holdNextAcquire = () => {
    let release: () => void = () => undefined;
    let reached: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => (reached = resolve));
    limiter.acquire.mockImplementationOnce(() => {
      reached();
      return new Promise<void>((resolve) => (release = resolve));
    });
    return { asked, release: () => release() };
  };

  /** The next poll never answers until `answer` is called; `started` resolves when it is asked for. */
  const holdNextPoll = () => {
    let answer: () => void = () => undefined;
    let reached: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (reached = resolve));
    poll.poll.mockImplementationOnce(() => {
      reached();
      return new Promise<void>((resolve) => (answer = resolve));
    });
    return { started, answer: () => answer() };
  };

  /** With `reportSeconds: 0` the loop logs at the top of every dispatch: resolves when it starts its `count`th one. */
  const dispatchesStarted = (count: number) => {
    let reached: () => void = () => undefined;
    const dispatched = new Promise<void>((resolve) => (reached = resolve));
    Array.from({ length: count - 1 }).forEach(() => logger.info.mockImplementationOnce(() => undefined));
    logger.info.mockImplementationOnce(() => reached());
    return dispatched;
  };

  /** Every next slot of the limiter takes a second of the clock, as a limiter at one request a second does. */
  const slotsTakeASecond = (count: number) => {
    Array.from({ length: count }).forEach(() =>
      limiter.acquire.mockImplementationOnce(async () => {
        nowMs += 1000;
      }),
    );
  };

  /** Lets the loop run until its first sleep, and returns that sleep to release. */
  const runUntilFirstSleep = async () => {
    const first = holdNextSleep();
    loop.start();
    await first.sleepStarted;
    return first;
  };

  const stopAfter = async (lastSleep: { release: () => void }) => {
    const stopping = loop.stop();
    lastSleep.release();
    await stopping;
  };

  describe('polls the due competitors', () => {
    it('polls a competitor that was never polled', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();

      await loop.tick();

      expect(poll.poll).toHaveBeenCalledTimes(1);
      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('ends a tick without waiting for a poll an earlier tick started', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm')).mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest();
      stubNewest();
      poll.poll.mockReturnValueOnce(new Promise(() => undefined));
      void loop.tick();
      await vi.waitFor(() => expect(poll.poll).toHaveBeenCalledTimes(1));

      await loop.tick();

      expect(poll.poll).toHaveBeenLastCalledWith(expect.objectContaining({ competitorId: 'orbit-hr' }));
    });

    it('does not poll a competitor polled within the interval', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 899));

      await loop.tick();

      expect(poll.poll).not.toHaveBeenCalled();
    });

    it('polls a competitor again after the interval', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 901));

      await loop.tick();

      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('polls a competitor whose last poll started exactly one interval ago', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 900));

      await loop.tick();

      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('logs a poll that fails and still polls the others', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest();
      poll.poll.mockRejectedValueOnce(new Error('database down'));

      await expect(loop.tick()).resolves.toBeUndefined();

      expect(poll.poll).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalledWith({
        message: 'Poll failed',
        details: { competitorId: expect.any(String), error: 'Error: database down' },
      });
    });

    it('does not poll a competitor with a poll in progress', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aPollInProgress('acme-crm', 5000));

      await loop.tick();

      expect(poll.poll).not.toHaveBeenCalled();
    });

    it('polls the never polled first, then the longest waiting', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
      stubNewest(aFinishedPoll('acme-crm', 1000), aFinishedPoll('orbit-hr', 5000));

      await loop.tick();

      expect(poll.poll).toHaveBeenNthCalledWith(1, expect.objectContaining({ competitorId: 'north-analytics' }));
      expect(poll.poll).toHaveBeenNthCalledWith(2, expect.objectContaining({ competitorId: 'orbit-hr' }));
      expect(poll.poll).toHaveBeenNthCalledWith(3, expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('reads the newest polls of the recent days only, in one query', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest();

      await loop.tick();

      expect(snapshots.find).toHaveBeenCalledTimes(1);
      expect(snapshots.find).toHaveBeenCalledWith({
        where: { competitorId: { in: ['acme-crm', 'orbit-hr'] }, createdAt: { gte: new Date('2026-11-30T09:45:00.000Z') } },
        newestPerCompetitor: true,
        limit: 1,
      });
    });

    it('counts a competitor with no poll in the recent days as the most overdue', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest(aFinishedPoll('acme-crm', 86_000));

      await loop.tick();

      expect(poll.poll).toHaveBeenNthCalledWith(1, expect.objectContaining({ competitorId: 'orbit-hr' }));
      expect(poll.poll).toHaveBeenNthCalledWith(2, expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('does not poll a removed competitor', async () => {
      competitors.find.mockResolvedValueOnce([]);

      await loop.tick();

      expect(snapshots.find).not.toHaveBeenCalled();
      expect(poll.poll).not.toHaveBeenCalled();
    });

    it('does not poll a competitor removed from the schedule', async () => {
      competitors.find.mockResolvedValueOnce([]);
      const sleep = await runUntilFirstSleep();
      const second = holdNextSleep();
      loop.add({ competitorId: 'acme-crm' });

      loop.remove({ competitorId: 'acme-crm' });
      sleep.release();
      await second.sleepStarted;

      expect(poll.poll).not.toHaveBeenCalled();
      await stopAfter(second);
    });
  });

  describe('removes a competitor while it is due', () => {
    it('does not start the poll of a competitor removed while it waits for a slot', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();
      const slot = holdNextAcquire();
      const lastSleep = holdNextSleep();
      loop.start();
      await slot.asked;

      loop.remove({ competitorId: 'acme-crm' });
      slot.release();
      await lastSleep.sleepStarted;

      expect(poll.poll).not.toHaveBeenCalled();
      await stopAfter(lastSleep);
    });
  });

  describe('does not wait for polls in flight', () => {
    it('does not let a slow answer hold up other competitors', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest();
      let answerAcme: () => void = () => undefined;
      let orbitPolled: () => void = () => undefined;
      const orbitWasPolled = new Promise<void>((resolve) => (orbitPolled = resolve));
      poll.poll.mockImplementationOnce(() => new Promise<void>((resolve) => (answerAcme = resolve)));
      poll.poll.mockImplementationOnce(async () => orbitPolled());

      const tick = loop.tick();

      await orbitWasPolled;
      answerAcme();
      await tick;
      expect(poll.poll).toHaveBeenNthCalledWith(2, expect.objectContaining({ competitorId: 'orbit-hr' }));
    });

    it('starts no poll while the polls in flight are at the cap, and starts the next when one finishes', async () => {
      loop = aLoop({ maxInFlight: 1, reportSeconds: 0 });
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest();
      const acme = holdNextPoll();
      const secondDispatch = dispatchesStarted(2);
      const lastSleep = holdNextSleep();

      loop.start();
      await acme.started;
      await secondDispatch;
      expect(poll.poll).toHaveBeenCalledTimes(1);

      acme.answer();
      await lastSleep.sleepStarted;

      expect(poll.poll).toHaveBeenCalledTimes(2);
      expect(poll.poll).toHaveBeenLastCalledWith(expect.objectContaining({ competitorId: 'orbit-hr' }));
      await stopAfter(lastSleep);
    });

    it('sleeps until the next competitor is due when nobody is', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 899.5));

      const sleep = await runUntilFirstSleep();

      expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 500 });
      await stopAfter(sleep);
    });

    it('sleeps at most a second, to notice an added competitor and a stop', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 800));

      const sleep = await runUntilFirstSleep();

      expect(sleeper.sleep).toHaveBeenCalledWith({ ms: 1000 });
      await stopAfter(sleep);
    });
  });

  describe('keeps the schedule', () => {
    it('refreshes it every period, keeping the start of a poll made since it was read', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm')).mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();
      stubNewest();
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 60_000;
      first.release();
      await second.sleepStarted;

      expect(competitors.find).toHaveBeenCalledTimes(2);
      expect(snapshots.update).toHaveBeenCalledTimes(2);
      expect(poll.poll).toHaveBeenCalledTimes(1);
      await stopAfter(second);
    });

    it('drops a competitor that no longer comes back from the refresh', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr')).mockResolvedValueOnce(tracked('orbit-hr'));
      stubNewest(aFinishedPoll('acme-crm', 800), aFinishedPoll('orbit-hr', 800));
      stubNewest(aFinishedPoll('orbit-hr', 800));
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 100_000;
      first.release();
      await second.sleepStarted;

      expect(poll.poll).toHaveBeenCalledTimes(1);
      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'orbit-hr' }));
      await stopAfter(second);
    });

    it('does not make a competitor due again when it is added while already scheduled', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 100));
      const first = await runUntilFirstSleep();
      const second = holdNextSleep();

      loop.add({ competitorId: 'acme-crm' });
      first.release();
      await second.sleepStarted;

      expect(poll.poll).not.toHaveBeenCalled();
      await stopAfter(second);
    });

    it('does not read the database between refreshes', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 800));
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 10_000;
      first.release();
      await second.sleepStarted;

      expect(competitors.find).toHaveBeenCalledTimes(1);
      expect(snapshots.find).toHaveBeenCalledTimes(1);
      await stopAfter(second);
    });

    it('polls an added competitor without waiting for the refresh', async () => {
      competitors.find.mockResolvedValueOnce([]);
      const first = await runUntilFirstSleep();
      const second = holdNextSleep();

      loop.add({ competitorId: 'acme-crm' });
      first.release();
      await second.sleepStarted;

      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
      expect(competitors.find).toHaveBeenCalledTimes(1);
      await stopAfter(second);
    });
  });

  describe('finishes the stuck polls', () => {
    it('finishes every poll left by a crash as interrupted in one write, before the newest polls are read', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 1000));

      await loop.tick();

      expect(snapshots.update).toHaveBeenCalledTimes(1);
      expect(snapshots.update.mock.invocationCallOrder[0]).toBeLessThan(snapshots.find.mock.invocationCallOrder[0]!);
      expect(snapshots.update).toHaveBeenCalledWith({
        where: { status: 'POLLING', createdAt: { lt: new Date('2026-12-01T09:58:30.000Z') } },
        data: {
          status: 'POLLED',
          fetchedAt: NOW,
          outcome: 'FAILED',
          failure: 'INTERRUPTED',
          stateId: null,
          changed: false,
        },
      });
      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('sweeps with the refresh, not at every dispatch', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 800));
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 10_000;
      first.release();
      await second.sleepStarted;

      expect(snapshots.update).toHaveBeenCalledTimes(1);
      await stopAfter(second);
    });
  });

  describe('splits the competitors between instances', () => {
    const TEN = tracked(
      'acme-crm',
      'orbit-hr',
      'north-analytics',
      'blue-sky',
      'delta-io',
      'echo-labs',
      'foxtrot-ai',
      'gamma-co',
      'hotel-hq',
      'indigo-dev',
    );

    it('polls only the first share on instance 0 of 2', async () => {
      loop = aLoop({ instanceIndex: 0, instanceCount: 2 });
      competitors.find.mockResolvedValueOnce(TEN);
      stubNewest();

      await loop.tick();

      expect(poll.poll).toHaveBeenCalledTimes(5);
      ['acme-crm', 'blue-sky', 'foxtrot-ai', 'hotel-hq', 'indigo-dev'].forEach((competitorId) =>
        expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId })),
      );
    });

    it('polls only the second share on instance 1 of 2', async () => {
      loop = aLoop({ instanceIndex: 1, instanceCount: 2 });
      competitors.find.mockResolvedValueOnce(TEN);
      stubNewest();

      await loop.tick();

      expect(poll.poll).toHaveBeenCalledTimes(5);
      ['delta-io', 'echo-labs', 'gamma-co', 'north-analytics', 'orbit-hr'].forEach((competitorId) =>
        expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId })),
      );
    });

    it('reads the newest polls of its share only', async () => {
      loop = aLoop({ instanceIndex: 1, instanceCount: 2 });
      competitors.find.mockResolvedValueOnce(TEN);
      stubNewest();

      await loop.tick();

      expect(snapshots.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            competitorId: { in: ['orbit-hr', 'north-analytics', 'delta-io', 'echo-labs', 'gamma-co'] },
          }),
        }),
      );
    });

    it('ignores an added competitor of another share', async () => {
      loop = aLoop({ instanceIndex: 0, instanceCount: 2 });
      competitors.find.mockResolvedValueOnce([]);
      const first = await runUntilFirstSleep();
      const second = holdNextSleep();

      loop.add({ competitorId: 'orbit-hr' });
      first.release();
      await second.sleepStarted;

      expect(poll.poll).not.toHaveBeenCalled();
      await stopAfter(second);
    });

    it('polls every competitor when the instance count is 1', async () => {
      competitors.find.mockResolvedValueOnce(TEN);
      stubNewest();

      await loop.tick();

      expect(poll.poll).toHaveBeenCalledTimes(10);
    });
  });

  describe('stays within the rate', () => {
    it('takes a slot from the limiter before each request', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
      stubNewest();

      await loop.tick();

      expect(limiter.acquire).toHaveBeenCalledTimes(3);
      expect(poll.poll).toHaveBeenCalledTimes(3);
    });

    it('pauses the limiter for the Retry-After of a 429 and waits for a slot again', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();
      poll.poll.mockImplementationOnce(async (req) => {
        await req.onRateLimited({ retryAfterSeconds: 5 });
      });

      await loop.tick();

      expect(limiter.pause).toHaveBeenCalledWith({ seconds: 5 });
      expect(limiter.acquire).toHaveBeenCalledTimes(2);
      expect(limiter.pause.mock.invocationCallOrder[0]).toBeLessThan(limiter.acquire.mock.invocationCallOrder[1]!);
    });
  });

  describe('stays within the rate when there are too many competitors', () => {
    it('Too many to fit the rate: each competitor is polled in turn, none waits longer than the others', async () => {
      loop = aLoop({ intervalSeconds: 2, requestsPerSecond: 1 });
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
      stubNewest();
      slotsTakeASecond(6);
      const seventhSlot = holdNextAcquire();

      loop.start();
      await seventhSlot.asked;
      const stopping = loop.stop();
      seventhSlot.release();
      await stopping;

      expect(poll.poll).toHaveBeenCalledTimes(6);
      expect(poll.poll).toHaveBeenNthCalledWith(1, expect.objectContaining({ competitorId: 'acme-crm' }));
      expect(poll.poll).toHaveBeenNthCalledWith(2, expect.objectContaining({ competitorId: 'orbit-hr' }));
      expect(poll.poll).toHaveBeenNthCalledWith(3, expect.objectContaining({ competitorId: 'north-analytics' }));
      expect(poll.poll).toHaveBeenNthCalledWith(4, expect.objectContaining({ competitorId: 'acme-crm' }));
      expect(poll.poll).toHaveBeenNthCalledWith(5, expect.objectContaining({ competitorId: 'orbit-hr' }));
      expect(poll.poll).toHaveBeenNthCalledWith(6, expect.objectContaining({ competitorId: 'north-analytics' }));
    });
  });

  describe('reports the budget', () => {
    it('logs the requests sent of the budget, the cycle and the most overdue competitor each report period', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr')).mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest(aFinishedPoll('orbit-hr', 880));
      stubNewest(aFinishedPoll('orbit-hr', 880));
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 60_000;
      first.release();
      await second.sleepStarted;

      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith({
        message: 'Polling budget',
        details: {
          requestsSent: 1,
          budget: 240,
          cycleSeconds: 900,
          mostOverdue: { competitorId: 'orbit-hr', overdueSeconds: 40 },
        },
      });
      await stopAfter(second);
    });

    it('reports a cycle longer than the interval when more competitors are tracked than the rate fits', async () => {
      loop = aLoop({ intervalSeconds: 2, requestsPerSecond: 1, reportSeconds: 0 });
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr', 'north-analytics'));
      stubNewest();

      const sleep = await runUntilFirstSleep();

      expect(logger.info).toHaveBeenNthCalledWith(1, {
        message: 'Polling budget',
        details: expect.objectContaining({ cycleSeconds: 3 }),
      });
      await stopAfter(sleep);
    });

    it('reports no overdue seconds for a competitor not yet due', async () => {
      loop = aLoop({ reportSeconds: 0 });
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 100));

      const sleep = await runUntilFirstSleep();

      expect(logger.info).toHaveBeenNthCalledWith(1, {
        message: 'Polling budget',
        details: expect.objectContaining({ mostOverdue: { competitorId: 'acme-crm', overdueSeconds: 0 } }),
      });
      await stopAfter(sleep);
    });

    it('counts the request a poll sends again after a 429', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm')).mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();
      stubNewest();
      poll.poll.mockImplementationOnce(async (req) => {
        await req.onRateLimited({ retryAfterSeconds: 5 });
      });
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 60_000;
      first.release();
      await second.sleepStarted;

      expect(logger.info).toHaveBeenCalledWith({
        message: 'Polling budget',
        details: expect.objectContaining({ requestsSent: 2 }),
      });
      await stopAfter(second);
    });

    it('reports no overdue seconds for a competitor never polled', async () => {
      loop = aLoop({ reportSeconds: 0 });
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();

      const sleep = await runUntilFirstSleep();

      expect(logger.info).toHaveBeenNthCalledWith(1, {
        message: 'Polling budget',
        details: expect.objectContaining({ mostOverdue: { competitorId: 'acme-crm', overdueSeconds: null } }),
      });
      await stopAfter(sleep);
    });

    it('reports no most overdue competitor when none is tracked', async () => {
      loop = aLoop({ reportSeconds: 0 });
      competitors.find.mockResolvedValueOnce([]);

      const sleep = await runUntilFirstSleep();

      expect(logger.info).toHaveBeenNthCalledWith(1, {
        message: 'Polling budget',
        details: expect.objectContaining({ mostOverdue: null }),
      });
      await stopAfter(sleep);
    });

    it('counts the requests of each report period on its own', async () => {
      competitors.find
        .mockResolvedValueOnce(tracked('acme-crm'))
        .mockResolvedValueOnce(tracked('acme-crm'))
        .mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();
      stubNewest();
      stubNewest();
      const first = holdNextSleep();
      const second = holdNextSleep();
      const third = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 60_000;
      first.release();
      await second.sleepStarted;
      nowMs += 60_000;
      second.release();
      await third.sleepStarted;

      expect(logger.info).toHaveBeenNthCalledWith(1, {
        message: 'Polling budget',
        details: expect.objectContaining({ requestsSent: 1 }),
      });
      expect(logger.info).toHaveBeenNthCalledWith(2, {
        message: 'Polling budget',
        details: expect.objectContaining({ requestsSent: 0, budget: 240 }),
      });
      await stopAfter(third);
    });

    it('logs nothing before the report period has passed', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest(aFinishedPoll('acme-crm', 800));
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      nowMs += 10_000;
      first.release();
      await second.sleepStarted;

      expect(logger.info).not.toHaveBeenCalled();
      await stopAfter(second);
    });
  });

  describe('start and stop', () => {
    it('logs a failed dispatch and keeps going', async () => {
      competitors.find.mockRejectedValueOnce(new Error('database down'));
      const first = holdNextSleep();
      const second = holdNextSleep();

      loop.start();
      await first.sleepStarted;
      first.release();
      await second.sleepStarted;

      expect(logger.error).toHaveBeenCalledWith({
        message: 'Polling tick failed',
        details: { error: 'Error: database down' },
      });
      expect(sleeper.sleep).toHaveBeenNthCalledWith(1, { ms: 1000 });
      await stopAfter(second);
    });

    it('starts no more polls once stopped', async () => {
      competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
      stubNewest();
      limiter.acquire.mockResolvedValueOnce(undefined);
      const secondSlot = holdNextAcquire();

      loop.start();
      await secondSlot.asked;
      const stopping = loop.stop();
      secondSlot.release();
      await stopping;

      expect(poll.poll).toHaveBeenCalledTimes(1);
      expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    });

    it('waits for the polls in flight when stopped', async () => {
      const events: string[] = [];
      let finishPoll: () => void = () => undefined;
      let pollStarted: () => void = () => undefined;
      const pollWasStarted = new Promise<void>((resolve) => (pollStarted = resolve));
      competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
      stubNewest();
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
    });
  });
});
