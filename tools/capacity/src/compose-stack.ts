import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { CapacityStack, CapacityUrls } from './capacity-stack.js';

const COMPOSE_FILE = resolve(import.meta.dirname, '../../../compose.yaml');
/** The source as the server reaches it, inside the Compose network. */
const SOURCE_BASE_URL = 'http://capacity-source:4003';

/** Where the stack of `compose.yaml` listens on this machine (the published ports). */
export const COMPOSE_URLS: CapacityUrls = {
  databaseUrl: 'postgresql://competitor_pulse:competitor_pulse@localhost:54320/competitor_pulse',
  apiUrl: 'http://localhost:3000',
  sourceUrl: 'http://localhost:4003',
};

/** The Compose services of a capacity run: the server and the fake source, from the repository's `compose.yaml`. */
export class ComposeStack implements CapacityStack {
  /** Builds the images, starts the database and migrates it, so it can be seeded before the server starts. */
  async prepare(): Promise<void> {
    await this.compose(['build', 'server', 'capacity-source', 'mock-llm'], {});
    await this.compose(['up', '--detach', '--wait', 'postgres'], {});
    await this.compose(['run', '--rm', '--no-deps', 'server', 'npm', 'run', 'migrate'], {});
  }

  /** Starts the server on the capacity source and the mock LLM with the clock, and waits until all are healthy or running. */
  async start(req: { clockStart: Date }): Promise<void> {
    await this.compose(['up', '--detach', '--wait', 'postgres', 'capacity-source', 'mock-llm', 'server'], {
      CLOCK_START: req.clockStart.toISOString(),
      CLOCK_SPEED: '1',
      LISTING_SOURCE_BASE_URL: SOURCE_BASE_URL,
    });
  }

  /** Stops the server and the source: seeded competitors must not be polled after the run. */
  async stop(): Promise<void> {
    await this.compose(['stop', 'server', 'capacity-source', 'mock-llm'], {});
  }

  private async compose(args: string[], env: Record<string, string>): Promise<void> {
    await promisify(execFile)('docker', ['compose', '-f', COMPOSE_FILE, '--profile', 'capacity', ...args], {
      env: { ...process.env, ...env },
    });
  }
}
