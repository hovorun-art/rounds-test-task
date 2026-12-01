import { describe, expect, it } from 'vitest';
import { ServerConfigSchema } from './server.config.js';

const validEnv = {
  DATABASE_URL: 'postgresql://app:app@postgres:5432/app',
  LISTING_SOURCE_BASE_URL: 'http://listing-source:4002',
  LLM_BASE_URL: 'http://mock-llm:4001/v1',
  LLM_API_KEY: 'dummy',
  LLM_MODEL: 'mock',
};

describe('ServerConfigSchema', () => {
  it('uses port 3000 when PORT is not set', () => {
    const config = ServerConfigSchema.parse(validEnv);

    expect(config.PORT).toBe(3000);
  });

  it.each([
    ['DATABASE_URL that is not a URL', { DATABASE_URL: 'postgres' }, 'DATABASE_URL'],
    ['an empty LLM_API_KEY', { LLM_API_KEY: '' }, 'LLM_API_KEY'],
    ['an empty LLM_MODEL', { LLM_MODEL: '' }, 'LLM_MODEL'],
    ['PORT 0', { PORT: '0' }, 'PORT'],
    ['PORT that is not a whole number', { PORT: '30.5' }, 'PORT'],
  ])('refuses %s', (_case, override, variable) => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, ...override });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[variable]]);
  });
});
