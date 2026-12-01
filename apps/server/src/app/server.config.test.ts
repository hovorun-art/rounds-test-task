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

  it('polling settings are read with defaults', () => {
    const config = ServerConfigSchema.parse(validEnv);

    expect(config).toMatchObject({
      POLL_INTERVAL_SECONDS: 900,
      SOURCE_REQUESTS_PER_SECOND: 4,
      SOURCE_REQUEST_TIMEOUT_SECONDS: 10,
      POLL_DEADLINE_SECONDS: 120,
      POLL_STUCK_MARGIN_SECONDS: 30,
    });
  });

  it('refuses a poll deadline shorter than the request timeout', () => {
    const result = ServerConfigSchema.safeParse({
      ...validEnv,
      SOURCE_REQUEST_TIMEOUT_SECONDS: '60',
      POLL_DEADLINE_SECONDS: '30',
    });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['POLL_DEADLINE_SECONDS']]);
  });

  it('accepts a poll deadline equal to the request timeout', () => {
    const config = ServerConfigSchema.parse({
      ...validEnv,
      SOURCE_REQUEST_TIMEOUT_SECONDS: '30',
      POLL_DEADLINE_SECONDS: '30',
    });

    expect(config.POLL_DEADLINE_SECONDS).toBe(30);
  });

  it('reads polling settings given as text over the defaults', () => {
    const config = ServerConfigSchema.parse({
      ...validEnv,
      POLL_INTERVAL_SECONDS: '60',
      SOURCE_REQUESTS_PER_SECOND: '2.5',
      SOURCE_REQUEST_TIMEOUT_SECONDS: '5',
      POLL_DEADLINE_SECONDS: '20',
      POLL_STUCK_MARGIN_SECONDS: '10',
    });

    expect(config).toMatchObject({
      POLL_INTERVAL_SECONDS: 60,
      SOURCE_REQUESTS_PER_SECOND: 2.5,
      SOURCE_REQUEST_TIMEOUT_SECONDS: 5,
      POLL_DEADLINE_SECONDS: 20,
      POLL_STUCK_MARGIN_SECONDS: 10,
    });
  });

  it.each([
    ['POLL_INTERVAL_SECONDS', '0'],
    ['SOURCE_REQUESTS_PER_SECOND', '-1'],
    ['SOURCE_REQUEST_TIMEOUT_SECONDS', 'ten'],
    ['POLL_DEADLINE_SECONDS', '0'],
    ['POLL_STUCK_MARGIN_SECONDS', '-5'],
  ])('refuses %s set to %s', (variable, value) => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, [variable]: value });

    expect(result.error?.issues.map((issue) => issue.path)).toContainEqual([variable]);
  });

  it('Missing variable', () => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, LISTING_SOURCE_BASE_URL: undefined });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['LISTING_SOURCE_BASE_URL']]);
  });

  it.each([
    ['LISTING_SOURCE_BASE_URL', 'not a url'],
    ['LLM_BASE_URL', 'not a url'],
  ])('Invalid URL: %s', (variable, value) => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, [variable]: value });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[variable]]);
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
