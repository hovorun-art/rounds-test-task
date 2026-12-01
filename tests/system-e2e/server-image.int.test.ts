import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { IMAGES, startServerWithDatabase } from '@competitor-pulse/test-support';
import { Network, type StartedNetwork, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('server image', () => {
  let network: StartedNetwork;
  const started: StartedTestContainer[] = [];
  const refusedServer = `competitor-pulse-refused-${randomUUID()}`;

  beforeAll(async () => {
    network = await new Network().start();
  });
  afterAll(async () => {
    await promisify(execFile)('docker', ['rm', '-f', refusedServer]);
    await Promise.all(started.map((container) => container.stop()));
    await network.stop();
  });

  it('Server image migrates on start', async () => {
    const { server } = await startServerWithDatabase({ network, started });

    const response = await fetch(`http://${server.getHost()}:${server.getMappedPort(3000)}/api/health`);
    const logs = await promisify(execFile)('docker', ['logs', server.getId()]);

    expect(response.status).toBe(200);
    expect(logs.stdout).toContain('"msg":"Database migrated"');
  });

  it('Missing variable', async () => {
    // Every variable but LISTING_SOURCE_BASE_URL, and a database nobody listens on: the config is checked first.
    const env = {
      DATABASE_URL: 'postgresql://test:test@nowhere:5432/test',
      LLM_BASE_URL: 'http://mock-llm:4001/v1',
      LLM_API_KEY: 'test-key',
      LLM_MODEL: 'test-model',
    };

    const run = promisify(execFile)(
      'docker',
      ['run', '--name', refusedServer, ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), IMAGES.server],
      { timeout: 30_000 },
    );

    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('Invalid configuration: LISTING_SOURCE_BASE_URL'),
    });
  });
});
