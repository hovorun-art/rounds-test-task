import { DAY_MS, UtcDaysImpl } from '@competitor-pulse/kernel';
import { Client } from 'pg';
import type { CapacityOptions } from './capacity-args.js';
import type { CapacityStack } from './capacity-stack.js';
import { COMPOSE_URLS, ComposeStack } from './compose-stack.js';
import { ListingGenerator } from './generator.js';
import { Measurements } from './measurements.js';
import { CapacityReport } from './report.js';
import { RunningStack } from './running-stack.js';
import { Seeder } from './seeder.js';

const RETENTION_DAYS = 90;
/** Days of history seeded: the retention and the day that expires at the first midnight of the run. */
const SEEDED_DAYS = RETENTION_DAYS + 1;
/** The source's request limit and the cycle it gives 6,000 competitors at the full volume. */
const SOURCE_RATE = 5;
const FULL_COMPETITORS = 6000;
const CYCLE_SECONDS = FULL_COMPETITORS / SOURCE_RATE;
/** The server's clock starts this long before a UTC midnight. */
const LEAD_SECONDS = 120;

/**
 * Seeds an empty database with 91 days of generated history, starts the server against the fake source with its clock
 * just before a UTC midnight, lets it run, and prints what it measured. The clock is the server's own, so the
 * midnight is the next one after now, whatever the date. With URLs given, the stack already runs elsewhere (a deployed
 * host): the runner does not touch Compose, and the server and the source are started by hand with the printed clock.
 */
export class CapacityRunner {
  constructor(private readonly p: CapacityOptions) {}

  async run(): Promise<string> {
    const midnight = new UtcDaysImpl().nextMidnight({ time: new Date() });
    const startedAt = new Date(midnight.getTime() - LEAD_SECONDS * 1000);
    const urls = this.p.urls ?? COMPOSE_URLS;
    const stack: CapacityStack =
      this.p.urls === null
        ? new ComposeStack()
        : new RunningStack({ print: console.log, fetch, sleep: (ms) => this.sleep(ms) }, this.p.urls);
    console.log('Preparing the database');
    await stack.prepare();
    const client = new Client({ connectionString: urls.databaseUrl });
    await client.connect();
    try {
      console.log(`Seeding ${SEEDED_DAYS} days up to ${startedAt.toISOString()}`);
      const competitors = Math.max(1, Math.round(FULL_COMPETITORS * this.p.scale));
      const seed = await new Seeder(
        { client, generator: new ListingGenerator() },
        { competitors, from: new Date(midnight.getTime() - SEEDED_DAYS * DAY_MS), until: startedAt, cycleSeconds: CYCLE_SECONDS },
      ).run();
      const measurements = (endedAt: Date) =>
        new Measurements(
          { client },
          {
            startedAt,
            endedAt,
            midnight,
            retentionDays: RETENTION_DAYS,
            sourceRate: SOURCE_RATE,
            sourceUrl: urls.sourceUrl,
            apiUrl: urls.apiUrl,
          },
        );
      const before = await measurements(startedAt).snapshot();

      console.log(`Starting the server with its clock at ${startedAt.toISOString()} for ${this.p.minutes} minutes`);
      // Counted from when both answer: a stack started by hand may take a while, and its clock starts with it.
      await stack.start({ clockStart: startedAt });
      const startedReal = Date.now();
      await this.sleep(this.p.minutes * 60_000 - (Date.now() - startedReal));

      const endedAt = new Date(startedAt.getTime() + (Date.now() - startedReal));
      const run = await measurements(endedAt).measure();
      const after = await measurements(endedAt).snapshot();
      return new CapacityReport().format({ seed, before, after, run, minutes: this.p.minutes, midnight });
    } finally {
      await stack.stop();
      await client.end();
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }
}
