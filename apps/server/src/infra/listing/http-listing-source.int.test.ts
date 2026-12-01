import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpListingSource } from './http-listing-source.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

describe('HttpListingSource', () => {
  let server: Server;
  let handle: Handler;
  let source: HttpListingSource;
  let quickSource: HttpListingSource;
  let port: number;

  beforeAll(async () => {
    server = createServer((req, res) => handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    source = new HttpListingSource({ baseUrl: `http://127.0.0.1:${port}`, requestTimeoutSeconds: 2 });
    quickSource = new HttpListingSource({ baseUrl: `http://127.0.0.1:${port}`, requestTimeoutSeconds: 0.2 });
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('answers a listing for a 200 and asks for the encoded id', async () => {
    let requestedUrl = '';
    handle = (req, res) => {
      requestedUrl = req.url ?? '';
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"title":"Acme"}');
    };

    const answer = await source.fetch({ competitorId: 'acme crm' });

    expect(answer).toEqual({ kind: 'LISTED', raw: { title: 'Acme' } });
    expect(requestedUrl).toBe('/listings/acme%20crm');
  });

  it('does not double the slash for a base URL that ends with one', async () => {
    let requestedUrl = '';
    handle = (req, res) => {
      requestedUrl = req.url ?? '';
      res.writeHead(200).end('{}');
    };
    const slashed = new HttpListingSource({
      baseUrl: `http://127.0.0.1:${port}/`,
      requestTimeoutSeconds: 2,
    });

    await slashed.fetch({ competitorId: 'acme-crm' });

    expect(requestedUrl).toBe('/listings/acme-crm');
  });

  it.each([
    ['an array', '[1,2]'],
    ['null', 'null'],
    ['a number', '42'],
  ])('keeps a 200 with JSON that is %s as unreadable', async (_name, body) => {
    handle = (_req, res) => res.writeHead(200).end(body);

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'UNREADABLE',
    });
  });

  it('answers not listed for a 404', async () => {
    handle = (_req, res) => res.writeHead(404).end('{"error":"not_found"}');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'NOT_LISTED',
    });
  });

  it('answers rate limited with the Retry-After seconds for a 429', async () => {
    handle = (_req, res) => res.writeHead(429, { 'retry-after': '3' }).end('{}');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'RATE_LIMITED',
      retryAfterSeconds: 3,
    });
  });

  it.each([
    ['is missing', {}],
    ['is 0', { 'retry-after': '0' }],
    ['is not a number', { 'retry-after': 'soon' }],
  ])('answers rate limited with 1 second when Retry-After %s', async (_name, headers) => {
    handle = (_req, res) => res.writeHead(429, headers).end('{}');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'RATE_LIMITED',
      retryAfterSeconds: 1,
    });
  });

  it('keeps a timeout as a failure with its reason', async () => {
    handle = () => undefined;

    expect(await quickSource.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'TIMEOUT',
    });
  });

  it('keeps a body that stops mid-way as a timeout', async () => {
    handle = (_req, res) => {
      res.writeHead(200);
      res.write('{"ti');
    };

    expect(await quickSource.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'TIMEOUT',
    });
  });

  it('keeps an unreachable source as a failure with its reason', async () => {
    handle = (req) => req.socket.destroy();

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'UNREACHABLE',
    });
  });

  it('keeps a source that refuses the connection as unreachable', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const refused = new HttpListingSource({
      baseUrl: `http://127.0.0.1:${closedPort}`,
      requestTimeoutSeconds: 1,
    });

    expect(await refused.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'UNREACHABLE',
    });
  });

  it.each([[500], [204]])('keeps a %i status as a failure with its reason', async (status) => {
    handle = (_req, res) => res.writeHead(status).end();

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'ERROR_STATUS',
    });
  });

  it('keeps a 301 with a Location as a failure instead of following it', async () => {
    handle = (req, res) => {
      if (req.url === '/moved') {
        res.writeHead(200).end('{"title":"Moved"}');
        return;
      }
      res.writeHead(301, { location: '/moved' }).end();
    };

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'ERROR_STATUS',
    });
  });

  it('keeps a body that is not JSON as a failure with its reason', async () => {
    handle = (_req, res) => res.writeHead(200).end('<html>maintenance</html>');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({
      kind: 'FAILED',
      failure: 'UNREADABLE',
    });
  });
});
