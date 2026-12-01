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
    const { server } = await startServerWithDatabase({ network, started });

    const response = await fetch(`http://${server.getHost()}:${server.getMappedPort(3000)}/api/health`);
    const logs = await promisify(execFile)('docker', ['logs', server.getId()]);

    expect(response.status).toBe(200);
    expect(logs.stdout + logs.stderr).toContain('prisma migrate deploy');
  });

  it('Missing variable', async () => {
    await buildImage(SERVER_IMAGE);

    const run = promisify(execFile)('docker', [
      'run', '--rm',
      '-e', 'DATABASE_URL=postgresql://test:test@postgres:5432/test',
      '-e', 'LLM_BASE_URL=http://mock-llm:4001/v1',
      '-e', 'LLM_API_KEY=test-key',
      '-e', 'LLM_MODEL=test-model',
      SERVER_IMAGE.name, 'node', 'dist/main.js',
    ]);

    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('Invalid configuration: LISTING_SOURCE_BASE_URL"'),
    });
  });
});
