import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const repositoryRoot = resolve(import.meta.dirname, '../../..');

/** The PostgreSQL image the tests start, the same as the one in compose.yaml. */
export const POSTGRES_IMAGE = 'postgres:18-alpine';

/** The images `docker compose build` makes: the Compose project name, then the service. */
export const IMAGES = {
  server: 'competitor-pulse-server',
  web: 'competitor-pulse-web',
  listingSource: 'competitor-pulse-listing-source',
  mockLlm: 'competitor-pulse-mock-llm',
  capacitySource: 'competitor-pulse-capacity-source',
};

/** Builds every image the way Compose does, the capacity source included, with BuildKit, so a rebuild reuses its cache and replaces the image. */
export function buildImages(): void {
  execFileSync('docker', ['compose', '--env-file', '/dev/null', '--profile', 'capacity', 'build'], {
    cwd: repositoryRoot,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}
