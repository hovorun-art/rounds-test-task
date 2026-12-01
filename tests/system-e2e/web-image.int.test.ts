import { IMAGES } from '@competitor-pulse/test-support';
import { GenericContainer, Network, type StartedNetwork, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** A stand-in for the server, run by Node in the server image: the health body at /api/health, 404 elsewhere. */
const STUB_SERVER = `require('node:http').createServer((request, response) => {
  if (request.url !== '/api/health') return response.writeHead(404).end();
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ status: 'ok' }));
}).listen(3000);`;

describe('web image', () => {
  let network: StartedNetwork;
  const started: StartedTestContainer[] = [];
  let webUrl: string;

  beforeAll(async () => {
    network = await new Network().start();
    started.push(
      await new GenericContainer(IMAGES.server)
        .withNetwork(network)
        .withNetworkAliases('server')
        .withEntrypoint(['node', '--input-type=commonjs', '-e', STUB_SERVER])
        .withWaitStrategy(Wait.forListeningPorts())
        .withExposedPorts(3000)
        .start(),
    );
    const web = await new GenericContainer(IMAGES.web)
      .withNetwork(network)
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp('/', 8080))
      .start();
    started.push(web);
    webUrl = `http://${web.getHost()}:${web.getMappedPort(8080)}`;
  });
  afterAll(async () => {
    await Promise.all(started.map((container) => container.stop()));
    await network.stop();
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
