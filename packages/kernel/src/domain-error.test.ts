import { describe, expect, it } from 'vitest';
import { DomainError } from './domain-error.js';

describe('DomainError', () => {
  it('carries its code, message and details', () => {
    const error = new DomainError({ code: 'NOT_FOUND', message: 'No such competitor', details: { id: 'abc' } });

    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('No such competitor');
    expect(error.details).toEqual({ id: 'abc' });
  });

  it('has empty details when none are given', () => {
    const error = new DomainError({ code: 'INTERNAL', message: 'Boom' });

    expect(error.details).toEqual({});
  });

  it('is named after its subclass', () => {
    class CompetitorNotFoundError extends DomainError {}

    const error = new CompetitorNotFoundError({ code: 'NOT_FOUND', message: 'No such competitor' });

    expect(error.name).toBe('CompetitorNotFoundError');
    expect(error).toBeInstanceOf(DomainError);
  });
});
