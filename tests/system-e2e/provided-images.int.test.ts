import { buildImage } from '@competitor-pulse/test-support';
import { type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, describe, expect, it } from 'vitest';

describe('provided app images', () => {
  const started: StartedTestContainer[] = [];
  afterAll(() => Promise.all(started.map((container) => container.stop())));

  async function getFromImage({ dockerfile, name, port, path }: { dockerfile: string; name: string; port: number; path: string }) {
    const image = await buildImage({ dockerfile, name });
    const container = await image
      .withEnvironment({ PORT: String(port) })
      .withExposedPorts(port)
      .withWaitStrategy(Wait.forHttp(path, port))
      .start();
    started.push(container);
    return fetch(`http://${container.getHost()}:${container.getMappedPort(port)}${path}`);
  }

  it('Listing source image answers health', async () => {
    const response = await getFromImage({
      dockerfile: 'docker/listing-source.Dockerfile',
      name: 'competitor-pulse-listing-source-test',
      port: 4002,
      path: '/health',
    });

    expect(response.status).toBe(200);
  });

  it('Mock LLM image answers stats', async () => {
    const response = await getFromImage({
      dockerfile: 'docker/mock-llm.Dockerfile',
      name: 'competitor-pulse-mock-llm-test',
      port: 4001,
      path: '/control/stats',
    });

    expect(response.status).toBe(200);
  });
});
