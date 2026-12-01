import { z } from 'zod';

export const ServerConfigSchema = z.object({
  DATABASE_URL: z.url(),
  LISTING_SOURCE_BASE_URL: z.url(),
  LLM_BASE_URL: z.url(),
  LLM_API_KEY: z.string().min(1),
  LLM_MODEL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

export const SERVER_CONFIG = Symbol('SERVER_CONFIG');
