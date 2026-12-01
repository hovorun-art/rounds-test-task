import { describe, expect, it } from 'vitest';
import { shouldRetryQuery } from './retry-query';

const aRefusal = (code: string) => new Error('GET /api/competitors failed', { cause: code });

describe('shouldRetryQuery', () => {
  it('does not retry a competitor that is not tracked', () => {
    expect(shouldRetryQuery(0, aRefusal('NOT_FOUND'))).toBe(false);
  });

  it('retries another server error', () => {
    expect(shouldRetryQuery(0, aRefusal('INTERNAL'))).toBe(true);
  });

  it('retries a failure that is not an answer of the server', () => {
    expect(shouldRetryQuery(0, new TypeError('Failed to fetch'))).toBe(true);
  });

  it('retries a third time', () => {
    expect(shouldRetryQuery(2, aRefusal('INTERNAL'))).toBe(true);
  });

  it('gives up after three retries', () => {
    expect(shouldRetryQuery(3, aRefusal('INTERNAL'))).toBe(false);
  });
});
