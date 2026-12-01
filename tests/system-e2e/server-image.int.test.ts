import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildImage, SERVER_IMAGE, startServerWithDatabase } from '@competitor-pulse/test-support';
import { Network, type StartedNetwork, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('server image', () => {
  let network: StartedNetwork;
  const started: StartedTestContainer[] = [];

  beforeAll(async () => {
    network = await new Network().start();
  });
  afterAll(async () => {
    await Promise.all(started.map((container) => container.stop()));
    await network.stop();
  });

  it('Server image migrates on start', async () => {
    const { database, server } = await startServerWithDatabase({ network });
    started.push(server, database);

    const response = await fetch(`http://${server.getHost()}:${server.getMappedPort(3000)}/api/health`);

    expect(response.status).toBe(200);
  });

  it('Server image exits on invalid configuration', async () => {
    await buildImage(SERVER_IMAGE);

    const run = promisify(execFile)(
      'docker',
      ['run', '--rm', '-e', 'DATABASE_URL=postgresql://test:test@postgres:5432/test', SERVER_IMAGE.name, 'node', 'dist/main.js'],
    );

    await expect(run).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining('LISTING_SOURCE_BASE_URL') });
  });
});
