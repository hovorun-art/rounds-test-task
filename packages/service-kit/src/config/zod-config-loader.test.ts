import { DomainError } from '@competitor-pulse/kernel';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { ZodConfigLoader } from './zod-config-loader.js';

const schema = z.object({
  LISTING_SOURCE_BASE_URL: z.url(),
  LLM_BASE_URL: z.url(),
  PORT: z.coerce.number(),
});

const validEnv = {
  LISTING_SOURCE_BASE_URL: 'http://listing-source:4002',
  LLM_BASE_URL: 'http://mock-llm:4001',
  PORT: '3000',
};

function loadError(env: Record<string, string>): DomainError {
  try {
    new ZodConfigLoader({ env }).load({ schema });
  } catch (error) {
    return error as DomainError;
  }
  throw new Error('expected the config to be refused');
}

describe('ZodConfigLoader', () => {
  it('loads the variables the schema describes', () => {
    const loader = new ZodConfigLoader({ env: validEnv });

    const config = loader.load({ schema });

    expect(config).toEqual({
      LISTING_SOURCE_BASE_URL: 'http://listing-source:4002',
      LLM_BASE_URL: 'http://mock-llm:4001',
      PORT: 3000,
    });
  });

  it('Missing variable', () => {
    const error = loadError({ LLM_BASE_URL: 'http://mock-llm:4001', PORT: '3000' });

    expect(error).toBeInstanceOf(DomainError);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details).toEqual({ variables: ['LISTING_SOURCE_BASE_URL'] });
    expect(error.message).toContain('LISTING_SOURCE_BASE_URL');
  });

  it('Invalid URL', () => {
    const error = loadError({ ...validEnv, LLM_BASE_URL: 'not a url' });

    expect(error.details).toEqual({ variables: ['LLM_BASE_URL'] });
    expect(error.message).toContain('LLM_BASE_URL');
  });

  it('names every invalid variable', () => {
    const error = loadError({ ...validEnv, LISTING_SOURCE_BASE_URL: 'x', LLM_BASE_URL: 'y' });

    expect(error.details).toEqual({ variables: ['LISTING_SOURCE_BASE_URL', 'LLM_BASE_URL'] });
  });
});
