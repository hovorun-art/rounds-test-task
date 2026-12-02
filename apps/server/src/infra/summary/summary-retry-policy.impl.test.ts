import type { Random } from '@competitor-pulse/kernel';
import { describe, expect, it } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { SummaryOutcome } from '../../domain/summary/summary-retry-policy.js';
import { SummaryRetryPolicyImpl } from './summary-retry-policy.impl.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const RECENT_POLL = new Date('2026-12-02T09:00:00.000Z');
const OLD_POLL = new Date('2026-12-01T09:00:00.000Z');

describe('SummaryRetryPolicyImpl', () => {
  const policy = (random: number) => {
    const randomPort = mockDeep<Random>();
    randomPort.next.mockReturnValueOnce(random);
    return new SummaryRetryPolicyImpl(
      { random: randomPort },
      { maxAttempts: 3, backoffSeconds: 60, backoffMaxSeconds: 900, capMaxAgeHours: 24 },
    );
  };
  const decide = (outcome: SummaryOutcome, attempts: number, random = 1, polledAt = RECENT_POLL) =>
    policy(random).decide({ outcome, attempts, polledAt, now: NOW });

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
  ])('retries a failure on attempt %i with jitter %i after a growing pause', (attempts, random, expected) => {
    expect(decide({ kind: 'FAILED' }, attempts, random)).toEqual({
      status: 'PENDING',
      attempts,
      nextAttemptAt: new Date(expected),
    });
  });

  it('never waits longer than the largest pause', () => {
    const longPolicy = new SummaryRetryPolicyImpl(
      { random: mockDeep<Random>({ next: () => 1 }) },
      { maxAttempts: 20, backoffSeconds: 60, backoffMaxSeconds: 900, capMaxAgeHours: 24 },
    );

    const decision = longPolicy.decide({ outcome: { kind: 'FAILED' }, attempts: 10, polledAt: RECENT_POLL, now: NOW });

    expect(decision.nextAttemptAt).toEqual(new Date('2026-12-02T10:15:00.000Z'));
  });

  it('ends unavailable when the last attempt failed', () => {
    expect(decide({ kind: 'FAILED' }, 3)).toEqual({ status: 'UNAVAILABLE', attempts: 3, nextAttemptAt: null });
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

  it('waits for the next UTC midnight at the cap and gives the attempt back', () => {
    expect(decide({ kind: 'CAP_REACHED' }, 1)).toEqual({
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: new Date('2026-12-03T00:00:00.000Z'),
    });
  });

  it('gives up at the cap for a poll older than the age', () => {
    expect(decide({ kind: 'CAP_REACHED' }, 1, 1, OLD_POLL)).toEqual({
      status: 'CAP_REACHED',
      attempts: 0,
      nextAttemptAt: null,
    });
  });
});
