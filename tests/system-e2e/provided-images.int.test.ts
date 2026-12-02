import { IMAGES } from '@competitor-pulse/test-support';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, describe, expect, it } from 'vitest';

describe('provided app images', () => {
  const started: StartedTestContainer[] = [];
  afterAll(() => Promise.all(started.map((container) => container.stop())));

  async function getFromImage({ image, port, path }: { image: string; port: number; path: string }) {
    const container = await new GenericContainer(image)
      .withExposedPorts(port)
      .withWaitStrategy(Wait.forHttp(path, port))
      .start();
    started.push(container);
    return fetch(`http://${container.getHost()}:${container.getMappedPort(port)}${path}`);
  }

  it('Listing source image answers health', async () => {
    const response = await getFromImage({ image: IMAGES.listingSource, port: 4002, path: '/health' });

    expect(response.status).toBe(200);
  });

  it('Capacity source image answers health', async () => {
    const response = await getFromImage({ image: IMAGES.capacitySource, port: 4003, path: '/health' });

    expect(response.status).toBe(200);
  });

  it('Mock LLM image answers stats', async () => {
    const response = await getFromImage({ image: IMAGES.mockLlm, port: 4001, path: '/control/stats' });

    expect(response.status).toBe(200);
  });
});
