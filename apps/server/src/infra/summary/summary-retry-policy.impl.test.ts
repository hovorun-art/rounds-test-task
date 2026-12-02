import type { Random } from '@competitor-pulse/kernel';
import { describe, expect, it } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { SummaryOutcome } from '../../domain/summary/summary-retry-policy.js';
import { SummaryRetryPolicyImpl } from './summary-retry-policy.impl.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const RECENT_POLL = new Date('2026-12-02T09:00:00.000Z');
const OLD_POLL = new Date('2026-12-01T09:00:00.000Z');

describe('SummaryRetryPolicyImpl', () => {
  const aPolicy = (jitter: number, maxAttempts = 3) => {
    const random = mockDeep<Random>();
    random.next.mockReturnValueOnce(jitter);
    const policy = new SummaryRetryPolicyImpl(
      { random },
      { maxAttempts, backoffSeconds: 60, backoffMaxSeconds: 900, capMaxAgeHours: 24 },
    );
    return { policy, random };
  };
  const decide = (
    outcome: SummaryOutcome,
    attempts: number,
    { jitter = 1, polledAt = RECENT_POLL, now = NOW } = {},
  ) => aPolicy(jitter).policy.decide({ outcome, attempts, polledAt, now });

  it('finishes a usable answer', () => {
    expect(decide({ kind: 'USABLE' }, 1)).toEqual({ status: 'DONE', attempts: 1, nextAttemptAt: null });
  });

  it('finishes an unusable answer', () => {
    expect(decide({ kind: 'UNUSABLE' }, 1)).toEqual({ status: 'UNUSABLE', attempts: 1, nextAttemptAt: null });
  });

  it.each([
    [1, 1, '2026-12-02T10:01:00.000Z'],
    [2, 1, '2026-12-02T10:02:00.000Z'],
    [1, 0, '2026-12-02T10:00:30.000Z'],
  ])('retries a failure on attempt %i with jitter %i after a growing pause', (attempts, jitter, expected) => {
    expect(decide({ kind: 'FAILED' }, attempts, { jitter })).toEqual({
      status: 'PENDING',
      attempts,
      nextAttemptAt: new Date(expected),
    });
  });

  it('never waits longer than the largest pause', () => {
    const { policy } = aPolicy(1, 20);

    const decision = policy.decide({ outcome: { kind: 'FAILED' }, attempts: 10, polledAt: RECENT_POLL, now: NOW });

    expect(decision.nextAttemptAt).toEqual(new Date('2026-12-02T10:15:00.000Z'));
  });

  it('ends unavailable when the last attempt failed', () => {
    expect(decide({ kind: 'FAILED' }, 3)).toEqual({ status: 'UNAVAILABLE', attempts: 3, nextAttemptAt: null });
  });

  it('ends unavailable when a failure comes with attempts over the limit', () => {
    expect(decide({ kind: 'FAILED' }, 4)).toEqual({ status: 'UNAVAILABLE', attempts: 4, nextAttemptAt: null });
  });

  it('waits for Retry-After on a 429 and gives the attempt back', () => {
    expect(decide({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 }, 2)).toEqual({
      status: 'PENDING',
      attempts: 1,
      nextAttemptAt: new Date('2026-12-02T10:00:30.000Z'),
    });
  });

  it('waits the growing pause on a 429 with no Retry-After', () => {
    expect(decide({ kind: 'RATE_LIMITED', retryAfterSeconds: null }, 1)).toEqual({
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: new Date('2026-12-02T10:01:00.000Z'),
    });
  });

  it('keeps 0 attempts when a 429 gives back an attempt that was never counted', () => {
    expect(decide({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 }, 0).attempts).toBe(0);
  });

  it('waits for the next UTC midnight at the cap and gives the attempt back', () => {
    expect(decide({ kind: 'CAP_REACHED' }, 1)).toEqual({
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: new Date('2026-12-03T00:00:00.000Z'),
    });
  });

  it('keeps 0 attempts at the cap when none was counted', () => {
    expect(decide({ kind: 'CAP_REACHED' }, 0).attempts).toBe(0);
  });

  it('waits for the following midnight when the cap is reached exactly at UTC midnight', () => {
    const atMidnight = new Date('2026-12-03T00:00:00.000Z');

    const decision = decide({ kind: 'CAP_REACHED' }, 1, { now: atMidnight, polledAt: atMidnight });

    expect(decision.nextAttemptAt).toEqual(new Date('2026-12-04T00:00:00.000Z'));
  });

  it('keeps waiting at the cap for a poll exactly as old as the age', () => {
    const polledAt = new Date('2026-12-01T10:00:00.000Z');

    expect(decide({ kind: 'CAP_REACHED' }, 1, { polledAt }).status).toBe('PENDING');
  });

  it('gives up at the cap for a poll one millisecond older than the age', () => {
    const polledAt = new Date('2026-12-01T09:59:59.999Z');

    expect(decide({ kind: 'CAP_REACHED' }, 1, { polledAt }).status).toBe('CAP_REACHED');
  });

  it('gives up at the cap for a poll older than the age', () => {
    expect(decide({ kind: 'CAP_REACHED' }, 1, { polledAt: OLD_POLL })).toEqual({
      status: 'CAP_REACHED',
      attempts: 0,
      nextAttemptAt: null,
    });
  });

  it.each<[string, SummaryOutcome, number]>([
    ['a failure with attempts left', { kind: 'FAILED' }, 1],
    ['a 429 without Retry-After', { kind: 'RATE_LIMITED', retryAfterSeconds: null }, 1],
  ])('draws the jitter once for %s', (_name, outcome, attempts) => {
    const { policy, random } = aPolicy(1);

    policy.decide({ outcome, attempts, polledAt: RECENT_POLL, now: NOW });

    expect(random.next).toHaveBeenCalledTimes(1);
  });

  it.each<[string, SummaryOutcome, number]>([
    ['a usable answer', { kind: 'USABLE' }, 1],
    ['an unusable answer', { kind: 'UNUSABLE' }, 1],
    ['a failure on the last attempt', { kind: 'FAILED' }, 3],
    ['a 429 with Retry-After', { kind: 'RATE_LIMITED', retryAfterSeconds: 30 }, 1],
    ['the cap', { kind: 'CAP_REACHED' }, 1],
  ])('does not draw the jitter for %s', (_name, outcome, attempts) => {
    const { policy, random } = aPolicy(1);

    policy.decide({ outcome, attempts, polledAt: RECENT_POLL, now: NOW });

    expect(random.next).not.toHaveBeenCalled();
  });

  it('gives the park the cut-off for old changes and the next UTC midnight as the wake-up time', () => {
    const { policy } = aPolicy(1);

    expect(policy.atCap({ now: NOW })).toEqual({
      olderThan: new Date('2026-12-01T10:00:00.000Z'),
      waitUntil: new Date('2026-12-03T00:00:00.000Z'),
    });
  });
});
