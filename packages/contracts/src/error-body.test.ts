import { describe, expect, it } from 'vitest';
import { ErrorBodySchema } from './error-body.js';

describe('ErrorBodySchema', () => {
  it('accepts a body with a known code', () => {
    const body = { code: 'NOT_FOUND', message: 'Route not found', details: {} };

    expect(ErrorBodySchema.parse(body)).toEqual(body);
  });

  it('rejects a code outside the closed list', () => {
    const body = { code: 'TEAPOT', message: 'No', details: {} };

    expect(ErrorBodySchema.safeParse(body).success).toBe(false);
  });
});
