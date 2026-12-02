import type { Random } from '@competitor-pulse/kernel';
import type {
  AtCapSummaryRetryPolicyRequest,
  AtCapSummaryRetryPolicyResponse,
  DecideSummaryRetryPolicyRequest,
  DecideSummaryRetryPolicyResponse,
  SummaryRetryPolicy,
} from '../../domain/summary/summary-retry-policy.js';

export interface SummaryRetryPolicyImplDeps {
  random: Random;
}

export interface SummaryRetryPolicyImplParams {
  maxAttempts: number;
  backoffSeconds: number;
  backoffMaxSeconds: number;
  /** A change that waits at the cap longer than this is given up. */
  capMaxAgeHours: number;
}

const DAY_MS = 24 * 3600 * 1000;

export class SummaryRetryPolicyImpl implements SummaryRetryPolicy {
  constructor(
    private readonly d: SummaryRetryPolicyImplDeps,
    private readonly p: SummaryRetryPolicyImplParams,
  ) {}

  decide(req: DecideSummaryRetryPolicyRequest): DecideSummaryRetryPolicyResponse {
    const { outcome, attempts, now } = req;
    const attemptsGivenBack = Math.max(0, attempts - 1);
    switch (outcome.kind) {
      case 'USABLE':
        return { status: 'DONE', attempts, nextAttemptAt: null };
      case 'UNUSABLE':
        return { status: 'UNUSABLE', attempts, nextAttemptAt: null };
      case 'FAILED':
        return attempts >= this.p.maxAttempts
          ? { status: 'UNAVAILABLE', attempts, nextAttemptAt: null }
          : { status: 'PENDING', attempts, nextAttemptAt: this.after(now, this.backoffMs(attempts)) };
      case 'RATE_LIMITED': {
        const waitMs = outcome.retryAfterSeconds === null ? this.backoffMs(attempts) : outcome.retryAfterSeconds * 1000;
        return { status: 'PENDING', attempts: attemptsGivenBack, nextAttemptAt: this.after(now, waitMs) };
      }
      case 'CAP_REACHED':
        return req.polledAt < this.atCap({ now }).olderThan
          ? { status: 'CAP_REACHED', attempts: attemptsGivenBack, nextAttemptAt: null }
          : { status: 'PENDING', attempts: attemptsGivenBack, nextAttemptAt: this.nextUtcMidnight(now) };
    }
  }

  atCap(req: AtCapSummaryRetryPolicyRequest): AtCapSummaryRetryPolicyResponse {
    return {
      olderThan: new Date(req.now.getTime() - this.p.capMaxAgeHours * 3600 * 1000),
      waitUntil: this.nextUtcMidnight(req.now),
    };
  }

  /** Doubles from the first pause up to the largest, then takes between half and all of it. */
  private backoffMs(attempts: number): number {
    const seconds = Math.min(this.p.backoffMaxSeconds, this.p.backoffSeconds * 2 ** Math.max(0, attempts - 1));
    return seconds * 1000 * (0.5 + 0.5 * this.d.random.next());
  }

  private after(now: Date, ms: number): Date {
    return new Date(now.getTime() + ms);
  }

  private nextUtcMidnight(now: Date): Date {
    return new Date((Math.floor(now.getTime() / DAY_MS) + 1) * DAY_MS);
  }
}
