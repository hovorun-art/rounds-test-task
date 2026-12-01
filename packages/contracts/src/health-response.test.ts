import { describe, expect, it } from 'vitest';
import { HealthResponseSchema } from './health-response.js';

describe('HealthResponseSchema', () => {
  it('accepts status ok', () => {
    expect(HealthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it('rejects any other status', () => {
    expect(HealthResponseSchema.safeParse({ status: 'down' }).success).toBe(false);
  });
});
