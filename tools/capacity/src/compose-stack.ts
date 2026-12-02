import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const COMPOSE_FILE = resolve(import.meta.dirname, '../../../compose.yaml');

/** The Compose services of a capacity run: the server and the fake source, from the repository's `compose.yaml`. */
export class ComposeStack {
  /** Builds the images, starts the database and migrates it, so it can be seeded before the server starts. */
  async prepare(): Promise<void> {
    await this.compose(['build', 'server', 'capacity-source'], {});
    await this.compose(['up', '--detach', '--wait', 'postgres'], {});
    await this.compose(['run', '--rm', '--no-deps', 'server', 'npm', 'run', 'migrate'], {});
  }

  /** Starts the server on the capacity source with the clock, and waits until both are healthy or running. */
  async start(req: { clockStart: Date; sourceBaseUrl: string }): Promise<void> {
    await this.compose(['up', '--detach', '--wait', 'postgres', 'capacity-source', 'server'], {
      CLOCK_START: req.clockStart.toISOString(),
      CLOCK_SPEED: '1',
      LISTING_SOURCE_BASE_URL: req.sourceBaseUrl,
    });
  }

  /** Stops the server and the source: seeded competitors must not be polled after the run. */
  async stop(): Promise<void> {
    await this.compose(['stop', 'server', 'capacity-source'], {});
  }

  private async compose(args: string[], env: Record<string, string>): Promise<void> {
    await promisify(execFile)('docker', ['compose', '-f', COMPOSE_FILE, '--profile', 'capacity', ...args], {
      env: { ...process.env, ...env },
    });
  }
}
