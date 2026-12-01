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

  let webUrl: string;

  beforeAll(async () => {
    await startServerWithDatabase({ network, started });
    const webImage = await buildImage({ dockerfile: 'apps/web/Dockerfile', name: 'competitor-pulse-web-test' });
    const web = await webImage
      .withNetwork(network)
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp('/', 8080))
      .start();
    started.push(web);
    webUrl = `http://${web.getHost()}:${web.getMappedPort(8080)}`;
  });

  it('Web app shows its page', async () => {
    const response = await fetch(`${webUrl}/`);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<title>CompetitorPulse</title>');
  });

  it('Web origin forwards the API', async () => {
    const response = await fetch(`${webUrl}/api/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
