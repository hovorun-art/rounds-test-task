import type { Clock, Sleeper } from '@competitor-pulse/kernel';
import type { Logger } from '@competitor-pulse/service-kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { CompetitorPoll } from '../../domain/polling/competitor-poll.js';
import type { SnapshotRecord, SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import type { WaitingRateLimiter } from '../rate/rate-limiter.js';
import { PollingLoopImpl } from './polling-loop.impl.js';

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
  const clock: Clock = { now: () => NOW };
  let loop: PollingLoopImpl;

  beforeEach(() => {
    [competitors, snapshots, poll, limiter, sleeper, logger].forEach((mock) => mockReset(mock));
    loop = new PollingLoopImpl(
      { competitors, snapshots, poll, limiter, clock, sleeper, logger },
      { intervalSeconds: 900, deadlineSeconds: 60, stuckMarginSeconds: 30 },
    );
  });

  /** The newest poll of each competitor, as one tick reads it; a competitor never polled has none. */
  const stubNewest = (...polls: SnapshotRecord[]) => {
    snapshots.find.mockResolvedValueOnce(polls);
  };

  it('polls a competitor that was never polled', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubNewest();

    await loop.tick();

    expect(poll.poll).toHaveBeenCalledTimes(1);
    expect(poll.poll).toHaveBeenCalledWith(expect.objectContaining({ competitorId: 'acme-crm' }));
    expect(snapshots.find).toHaveBeenCalledTimes(1);
    expect(snapshots.find).toHaveBeenCalledWith({
      where: { competitorId: { in: ['acme-crm'] } },
      newestPerCompetitor: true,
      limit: 1,
    });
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

    expect(snapshots.find).toHaveBeenCalledWith({
      where: { competitorId: { in: ['acme-crm', 'orbit-hr', 'north-analytics'] } },
      newestPerCompetitor: true,
      limit: 1,
    });
    expect(poll.poll).toHaveBeenNthCalledWith(1, expect.objectContaining({ competitorId: 'north-analytics' }));
    expect(poll.poll).toHaveBeenNthCalledWith(2, expect.objectContaining({ competitorId: 'orbit-hr' }));
    expect(poll.poll).toHaveBeenNthCalledWith(3, expect.objectContaining({ competitorId: 'acme-crm' }));
  });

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

  it('does not let a hanging source hold up other competitors', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm', 'orbit-hr'));
    stubNewest();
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

  it('finishes every poll left by a crash as interrupted in one write and polls its competitor again', async () => {
    competitors.find.mockResolvedValueOnce(tracked('acme-crm'));
    stubNewest(aFinishedPoll('acme-crm', 1000));
    await loop.tick();

    expect(snapshots.update).toHaveBeenCalledTimes(1);
    // finished before the newest polls are read, so the interrupted poll no longer counts as in progress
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

  it('reads no polls when no competitor is tracked', async () => {
    competitors.find.mockResolvedValueOnce([]);

    await loop.tick();

    expect(snapshots.find).not.toHaveBeenCalled();
  });

  describe('start and stop', () => {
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
      stubNewest();
      poll.poll.mockResolvedValueOnce(undefined);
      limiter.acquire.mockResolvedValueOnce(undefined);
      let release: () => void = () => undefined;
      let reached: () => void = () => undefined;
      const secondSlotAsked = new Promise<void>((resolve) => (reached = resolve));
      limiter.acquire.mockImplementationOnce(() => {
        reached();
        return new Promise<void>((resolve) => (release = resolve));
      });

      loop.start();
      await secondSlotAsked;
      const stopping = loop.stop();
      release();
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
      expect(competitors.find).toHaveBeenCalledTimes(1);
    });
  });
});
