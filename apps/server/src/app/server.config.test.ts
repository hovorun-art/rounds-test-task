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

  it('summary settings are read with defaults', () => {
    const config = ServerConfigSchema.parse(validEnv);

    expect(config).toMatchObject({
      LLM_DAILY_CAP: 2000,
      LLM_MAX_ATTEMPTS: 3,
      LLM_TIMEOUT_SECONDS: 15,
      LLM_LEASE_SECONDS: 30,
      LLM_BACKOFF_SECONDS: 60,
      LLM_BACKOFF_MAX_SECONDS: 900,
      LLM_CONCURRENCY: 4,
      LLM_CALLS_PER_MINUTE: 10,
      LLM_RATE_LIMIT_STREAK: 3,
      LLM_RATE_LIMIT_PAUSE_SECONDS: 3600,
      LLM_CAP_MAX_AGE_HOURS: 24,
      LLM_ASKED_LENGTH: 200,
      LLM_ANSWER_MAX_LENGTH: 300,
      LLM_FIELD_MAX_LENGTH: 300,
      LLM_TICK_SECONDS: 5,
    });
  });

  it('the lease is twice the call timeout unless it is set', () => {
    const config = ServerConfigSchema.parse({ ...validEnv, LLM_TIMEOUT_SECONDS: '20' });

    expect(config.LLM_LEASE_SECONDS).toBe(40);
  });

  it('reads summary settings given as text over the defaults', () => {
    const config = ServerConfigSchema.parse({
      ...validEnv,
      LLM_DAILY_CAP: '50',
      LLM_MAX_ATTEMPTS: '5',
      LLM_LEASE_SECONDS: '90',
      LLM_CONCURRENCY: '2',
    });

    expect(config).toMatchObject({ LLM_DAILY_CAP: 50, LLM_MAX_ATTEMPTS: 5, LLM_LEASE_SECONDS: 90, LLM_CONCURRENCY: 2 });
  });

  it.each([
    ['LLM_DAILY_CAP', '0'],
    ['LLM_MAX_ATTEMPTS', '2.5'],
    ['LLM_TIMEOUT_SECONDS', '-1'],
    ['LLM_CONCURRENCY', '0'],
    ['LLM_CALLS_PER_MINUTE', 'many'],
    ['LLM_ANSWER_MAX_LENGTH', '0'],
    ['LLM_LEASE_SECONDS', '0'],
    ['LLM_LEASE_SECONDS', 'long'],
    ['LLM_BACKOFF_SECONDS', '0'],
    ['LLM_BACKOFF_MAX_SECONDS', '-1'],
    ['LLM_RATE_LIMIT_STREAK', '0'],
    ['LLM_RATE_LIMIT_PAUSE_SECONDS', 'soon'],
    ['LLM_CAP_MAX_AGE_HOURS', '0'],
    ['LLM_ASKED_LENGTH', '-5'],
    ['LLM_FIELD_MAX_LENGTH', '0'],
    ['LLM_TICK_SECONDS', 'often'],
  ])('refuses %s set to %s', (variable, value) => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, [variable]: value });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[variable]]);
  });

  it('dispatcher, retention and clock settings are read with defaults', () => {
    const config = ServerConfigSchema.parse(validEnv);

    expect(config).toMatchObject({
      POLL_INSTANCE_INDEX: 0,
      POLL_INSTANCE_COUNT: 1,
      POLL_MAX_IN_FLIGHT: 50,
      POLL_REFRESH_SECONDS: 60,
      POLL_REPORT_SECONDS: 60,
      HISTORY_RETENTION_DAYS: 90,
      PARTITION_DAYS_AHEAD: 7,
      PARTITION_MAX_ATTEMPTS: 5,
      PARTITION_BACKOFF_SECONDS: 60,
      CLOCK_SPEED: 1,
    });
    expect(config.CLOCK_START).toBeUndefined();
  });

  it('reads dispatcher, retention and clock settings given as text over the defaults', () => {
    const config = ServerConfigSchema.parse({
      ...validEnv,
      POLL_INSTANCE_INDEX: '1',
      POLL_INSTANCE_COUNT: '2',
      POLL_MAX_IN_FLIGHT: '10',
      POLL_REFRESH_SECONDS: '30',
      POLL_REPORT_SECONDS: '5',
      HISTORY_RETENTION_DAYS: '30',
      PARTITION_DAYS_AHEAD: '3',
      PARTITION_MAX_ATTEMPTS: '2',
      PARTITION_BACKOFF_SECONDS: '0.5',
      CLOCK_START: '2026-12-01T23:55:00Z',
      CLOCK_SPEED: '10',
    });

    expect(config).toMatchObject({
      POLL_INSTANCE_INDEX: 1,
      POLL_INSTANCE_COUNT: 2,
      POLL_MAX_IN_FLIGHT: 10,
      POLL_REFRESH_SECONDS: 30,
      POLL_REPORT_SECONDS: 5,
      HISTORY_RETENTION_DAYS: 30,
      PARTITION_DAYS_AHEAD: 3,
      PARTITION_MAX_ATTEMPTS: 2,
      PARTITION_BACKOFF_SECONDS: 0.5,
      CLOCK_START: new Date('2026-12-01T23:55:00Z'),
      CLOCK_SPEED: 10,
    });
  });

  it('an instance takes its share of the source rate: the rate divided by the instance count', () => {
    const config = ServerConfigSchema.parse({
      ...validEnv,
      SOURCE_REQUESTS_PER_SECOND: '6',
      POLL_INSTANCE_INDEX: '1',
      POLL_INSTANCE_COUNT: '3',
    });

    expect(config.POLL_REQUESTS_PER_SECOND).toBe(2);
  });

  it.each([
    ['POLL_INSTANCE_INDEX', '-1'],
    ['POLL_MAX_IN_FLIGHT', '0'],
    ['POLL_REFRESH_SECONDS', '0'],
    ['POLL_REPORT_SECONDS', 'often'],
    ['HISTORY_RETENTION_DAYS', '2.5'],
    ['PARTITION_DAYS_AHEAD', '0'],
    ['PARTITION_MAX_ATTEMPTS', '0'],
    ['PARTITION_BACKOFF_SECONDS', '-1'],
    ['CLOCK_START', 'tomorrow'],
    ['CLOCK_SPEED', '0'],
  ])('refuses %s set to %s', (variable, value) => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, [variable]: value });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[variable]]);
  });

  it('refuses an instance count of 0', () => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, POLL_INSTANCE_COUNT: '0' });

    expect(result.error?.issues.map((issue) => issue.path)).toContainEqual(['POLL_INSTANCE_COUNT']);
  });

  it('refuses an instance index that is not below the instance count', () => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, POLL_INSTANCE_INDEX: '2', POLL_INSTANCE_COUNT: '2' });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['POLL_INSTANCE_INDEX']]);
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
    ['POLL_DEADLINE_SECONDS', 'soon'],
    ['POLL_STUCK_MARGIN_SECONDS', '-5'],
  ])('refuses %s set to %s', (variable, value) => {
    const result = ServerConfigSchema.safeParse({ ...validEnv, [variable]: value });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[variable]]);
  });

  it('Missing LISTING_SOURCE_BASE_URL', () => {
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
