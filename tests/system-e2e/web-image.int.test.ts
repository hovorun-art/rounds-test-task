import { IMAGES } from '@competitor-pulse/test-support';
import { GenericContainer, Network, type StartedNetwork, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** A stand-in for the server, run by Node in the server image: the health body at /api/health with headers of its own, 404 elsewhere. */
const STUB_SERVER = `require('node:http').createServer((request, response) => {
  if (request.url !== '/api/health') return response.writeHead(404).end();
  response.setHeader('content-type', 'application/json');
  response.setHeader('content-security-policy', "default-src 'none'");
  response.setHeader('x-frame-options', 'SAMEORIGIN');
  response.end(JSON.stringify({ status: 'ok' }));
}).listen(3000);`;

describe('web image', () => {
  let network: StartedNetwork;
  const started: StartedTestContainer[] = [];
  let webUrl: string;
  let scriptPath: string;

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
    const page = await (await fetch(`${webUrl}/`)).text();
    scriptPath = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1] ?? 'no script in the page';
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

  it('Page carries the security headers', async () => {
    const { headers } = await fetch(`${webUrl}/`);

    expect(headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(headers.get('content-security-policy')).toContain("style-src 'self' https://fonts.googleapis.com");
    expect(headers.get('strict-transport-security')).toContain('max-age=');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('permissions-policy')).toContain('camera=()');
    expect(headers.get('x-frame-options')).toBe('DENY');
  });

  it('Page carries the security headers on its assets', async () => {
    const { headers } = await fetch(`${webUrl}${scriptPath}`);

    expect(headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('Web server version is hidden', async () => {
    const { headers } = await fetch(`${webUrl}/`);

    expect(headers.get('server')).toBe('nginx');
  });

  it('API headers are not duplicated', async () => {
    const { headers } = await fetch(`${webUrl}/api/health`);

    expect(headers.get('content-security-policy')).toBe("default-src 'none'");
    expect(headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });

  it('Hashed assets are cached', async () => {
    const { status, headers } = await fetch(`${webUrl}${scriptPath}`);

    expect(status).toBe(200);
    expect(headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it.each(['/', '/competitors/some-id'])('Page is revalidated (%s)', async (path) => {
    const { headers } = await fetch(`${webUrl}${path}`);

    expect(headers.get('cache-control')).toBe('no-cache');
  });
});

