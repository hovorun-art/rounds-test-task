import { z } from 'zod';

const positiveNumber = (fallback: number) => z.coerce.number().positive().default(fallback);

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
  })
  .refine((config) => config.POLL_DEADLINE_SECONDS >= config.SOURCE_REQUEST_TIMEOUT_SECONDS, {
    path: ['POLL_DEADLINE_SECONDS'],
    message: 'The poll deadline cannot be shorter than the request timeout',
  });

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

export const SERVER_CONFIG = Symbol('SERVER_CONFIG');
