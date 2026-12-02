import { z } from 'zod';

const positiveNumber = (fallback: number) => z.coerce.number().positive().default(fallback);

const positiveInteger = (fallback: number) => z.coerce.number().int().positive().default(fallback);

export const ServerConfigSchema = z
  .object({
    DATABASE_URL: z.url(),
    LISTING_SOURCE_BASE_URL: z.url(),
    LLM_BASE_URL: z.url(),
    LLM_API_KEY: z.string().min(1),
    LLM_MODEL: z.string().min(1),
    PORT: z.coerce.number().int().positive().default(3000),
    POLL_INTERVAL_SECONDS: positiveNumber(900),
    SOURCE_REQUESTS_PER_SECOND: positiveNumber(4),
    SOURCE_REQUEST_TIMEOUT_SECONDS: positiveNumber(10),
    POLL_DEADLINE_SECONDS: positiveNumber(120),
    POLL_STUCK_MARGIN_SECONDS: positiveNumber(30),
    /** This instance polls the ids that hash to this index of `POLL_INSTANCE_COUNT` and takes its share of the rate. */
    POLL_INSTANCE_INDEX: z.coerce.number().int().min(0).default(0),
    POLL_INSTANCE_COUNT: positiveInteger(1),
    POLL_MAX_IN_FLIGHT: positiveInteger(50),
    POLL_REFRESH_SECONDS: positiveNumber(60),
    POLL_REPORT_SECONDS: positiveNumber(60),
    HISTORY_RETENTION_DAYS: positiveInteger(90),
    PARTITION_DAYS_AHEAD: positiveInteger(7),
    PARTITION_MAX_ATTEMPTS: positiveInteger(5),
    PARTITION_BACKOFF_SECONDS: positiveNumber(60),
    /** Off by default: the server's clock starts at this time and runs `CLOCK_SPEED` times faster than real time. */
    CLOCK_START: z.coerce.date().optional(),
    CLOCK_SPEED: positiveNumber(1),
    LLM_DAILY_CAP: positiveInteger(2000),
    LLM_MAX_ATTEMPTS: positiveInteger(3),
    LLM_TIMEOUT_SECONDS: positiveNumber(15),
    /** Left out, twice the call timeout. */
    LLM_LEASE_SECONDS: z.coerce.number().positive().optional(),
    LLM_BACKOFF_SECONDS: positiveNumber(60),
    LLM_BACKOFF_MAX_SECONDS: positiveNumber(900),
    LLM_CONCURRENCY: positiveInteger(4),
    LLM_CALLS_PER_MINUTE: positiveNumber(10),
    LLM_RATE_LIMIT_STREAK: positiveInteger(3),
    LLM_RATE_LIMIT_PAUSE_SECONDS: positiveNumber(3600),
    LLM_CAP_MAX_AGE_HOURS: positiveNumber(24),
    LLM_ASKED_LENGTH: positiveInteger(200),
    LLM_ANSWER_MAX_LENGTH: positiveInteger(300),
    LLM_FIELD_MAX_LENGTH: positiveInteger(300),
    LLM_TICK_SECONDS: positiveNumber(5),
  })
  .refine((config) => config.POLL_DEADLINE_SECONDS >= config.SOURCE_REQUEST_TIMEOUT_SECONDS, {
    path: ['POLL_DEADLINE_SECONDS'],
    message: 'The poll deadline cannot be shorter than the request timeout',
  })
  .refine((config) => config.POLL_INSTANCE_INDEX < config.POLL_INSTANCE_COUNT, {
    path: ['POLL_INSTANCE_INDEX'],
    message: 'The instance index must be below the instance count',
  })
  .transform((config) => ({
    ...config,
    LLM_LEASE_SECONDS: config.LLM_LEASE_SECONDS ?? 2 * config.LLM_TIMEOUT_SECONDS,
    /** The rate of this instance: the source's rate divided by the instance count. */
    POLL_REQUESTS_PER_SECOND: config.SOURCE_REQUESTS_PER_SECOND / config.POLL_INSTANCE_COUNT,
  }));

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

export const SERVER_CONFIG = Symbol('SERVER_CONFIG');
