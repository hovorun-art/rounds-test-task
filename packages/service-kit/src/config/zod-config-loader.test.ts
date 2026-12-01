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
    const loader = new ZodConfigLoader({ env: { LLM_BASE_URL: 'http://mock-llm:4001', PORT: '3000' } });

    const load = () => loader.load({ schema });

    expect(load).toThrow(
      new DomainError({
        code: 'VALIDATION_FAILED',
        message: 'Invalid configuration: LISTING_SOURCE_BASE_URL',
        details: { variables: ['LISTING_SOURCE_BASE_URL'] },
      }),
    );
  });

  it('Invalid URL', () => {
    const loader = new ZodConfigLoader({ env: { ...validEnv, LLM_BASE_URL: 'not a url' } });

    const load = () => loader.load({ schema });

    expect(load).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED', details: { variables: ['LLM_BASE_URL'] } }));
  });

  it('names every invalid variable', () => {
    const loader = new ZodConfigLoader({ env: { ...validEnv, LISTING_SOURCE_BASE_URL: 'x', LLM_BASE_URL: 'y' } });

    const load = () => loader.load({ schema });

    expect(load).toThrow('Invalid configuration: LISTING_SOURCE_BASE_URL, LLM_BASE_URL');
  });

  it('names a variable once when it breaks two rules', () => {
    const strict = z.object({ API_KEY: z.string().min(20).startsWith('sk-') });
    const loader = new ZodConfigLoader({ env: { API_KEY: 'x' } });

    const load = () => loader.load({ schema: strict });

    expect(load).toThrow(expect.objectContaining({ details: { variables: ['API_KEY'] } }));
  });
});
