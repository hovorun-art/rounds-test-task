import { describe, expect, it } from 'vitest';
import { ErrorBodySchema } from './error-body.js';

describe('ErrorBodySchema', () => {
  it('accepts a body with a known code', () => {
    const body = { code: 'NOT_FOUND', message: 'Route not found', details: {} };

    expect(ErrorBodySchema.parse(body)).toEqual(body);
  });

  it.each([
    ['a code outside the closed list', { code: 'TEAPOT', message: 'No', details: {} }, ['code']],
    ['a body without a message', { code: 'NOT_FOUND', details: {} }, ['message']],
    ['a body without details', { code: 'NOT_FOUND', message: 'No' }, ['details']],
    ['details that are not an object', { code: 'NOT_FOUND', message: 'No', details: 'oops' }, ['details']],
  ])('rejects %s', (_case, body, path) => {
    const result = ErrorBodySchema.safeParse(body);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });
});
