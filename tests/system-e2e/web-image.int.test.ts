import { buildImage, startServerWithDatabase } from '@competitor-pulse/test-support';
import { Network, type StartedNetwork, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('web image', () => {
  let network: StartedNetwork;
  const started: StartedTestContainer[] = [];

  beforeAll(async () => {
    network = await new Network().start();
  });
  afterAll(async () => {
    await Promise.all(started.map((container) => container.stop()));
    await network.stop();
  });

  it('Web origin forwards the API', async () => {
    const { database, server } = await startServerWithDatabase({ network });
    const webImage = await buildImage({ dockerfile: 'apps/web/Dockerfile', name: 'competitor-pulse-web-test' });
    const web = await webImage
      .withNetwork(network)
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp('/', 8080))
      .start();
    started.push(web, server, database);

    const response = await fetch(`http://${web.getHost()}:${web.getMappedPort(8080)}/api/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
