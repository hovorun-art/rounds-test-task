import { SystemClock } from '@competitor-pulse/kernel';
import { z } from 'zod';
import { FakeSource } from './fake-source.js';
import { ListingGenerator } from './generator.js';

const Config = z.object({
  PORT: z.coerce.number().int().positive().default(4003),
  RATE_LIMIT_PER_SECOND: z.coerce.number().positive().default(5),
  LATENCY_MS: z.coerce.number().min(0).default(400),
  CHANGES_PER_DAY: z.coerce.number().positive().default(1),
  FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.02),
  PARTIAL_RATE: z.coerce.number().min(0).max(1).default(0.01),
  DELISTED_RATE: z.coerce.number().min(0).max(1).default(0.01),
  /** Shared with the server: the time the run starts at and its speed. */
  CLOCK_START: z.coerce.date().optional(),
  CLOCK_SPEED: z.coerce.number().positive().default(1),
});

const config = Config.parse(process.env);
const source = new FakeSource(
  {
    generator: new ListingGenerator({
      changesPerDay: config.CHANGES_PER_DAY,
      failureRate: config.FAILURE_RATE,
      partialRate: config.PARTIAL_RATE,
      delistedRate: config.DELISTED_RATE,
    }),
    clock: new SystemClock({ start: config.CLOCK_START, speed: config.CLOCK_SPEED }),
  },
  { ratePerSecond: config.RATE_LIMIT_PER_SECOND, latencyMs: config.LATENCY_MS },
);

const url = await source.listen({ port: config.PORT });
console.log(`Capacity listing source on ${url}`);
