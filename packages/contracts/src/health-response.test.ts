import { describe, expect, it } from 'vitest';
import { HealthResponseSchema } from './health-response.js';

describe('HealthResponseSchema', () => {
  it('accepts status ok', () => {
    expect(HealthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it.each([
    ['any other status', { status: 'down' }],
    ['a body without a status', {}],
  ])('rejects %s', (_case, body) => {
    const result = HealthResponseSchema.safeParse(body);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['status']]);
  });
});
