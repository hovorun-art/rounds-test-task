import { resolve } from 'node:path';
import { GenericContainer } from 'testcontainers';

const repositoryRoot = resolve(import.meta.dirname, '../../..');

export const SERVER_IMAGE = { dockerfile: 'apps/server/Dockerfile', name: 'competitor-pulse-server-test' };

/** Builds an image from a Dockerfile of this repository; the build context is the repository root. */
export function buildImage({ dockerfile, name }: { dockerfile: string; name: string }) {
  return GenericContainer.fromDockerfile(repositoryRoot, dockerfile).build(name, { deleteOnExit: false });
}
