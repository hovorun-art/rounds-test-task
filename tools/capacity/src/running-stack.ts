import type { CapacityStack, CapacityUrls } from './capacity-stack.js';

const POLL_MS = 2000;

export interface RunningStackDeps {
  print: (line: string) => void;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/**
 * A stack someone else runs (a deployed host): the database is already migrated, and the person running the check
 * starts the server and the source with the clock it prints, then stops them. The runner only waits until both answer.
 */
export class RunningStack implements CapacityStack {
  constructor(
    private readonly d: RunningStackDeps,
    private readonly p: CapacityUrls,
  ) {}

  async prepare(): Promise<void> {}

  async start(req: { clockStart: Date }): Promise<void> {
    const clock = `CLOCK_START=${req.clockStart.toISOString()} CLOCK_SPEED=1`;
    this.d.print(`Start the capacity source (npm run source -w tools/capacity) with ${clock}`);
    this.d.print(`Start the server with ${clock} and LISTING_SOURCE_BASE_URL set to that source`);
    this.d.print(`Waiting for ${this.p.apiUrl}/api/health and ${this.p.sourceUrl}/health`);
    while (!((await this.answers(`${this.p.apiUrl}/api/health`)) && (await this.answers(`${this.p.sourceUrl}/health`)))) {
      await this.d.sleep(POLL_MS);
    }
  }

  async stop(): Promise<void> {
    this.d.print('Stop the server and the capacity source now: the seeded competitors must not be polled further');
  }

  private async answers(url: string): Promise<boolean> {
    try {
      return (await this.d.fetch(url)).ok;
    } catch {
      return false;
    }
  }
}
