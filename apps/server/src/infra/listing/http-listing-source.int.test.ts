import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpListingSource } from './http-listing-source.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

describe('HttpListingSource', () => {
  let server: Server;
  let handle: Handler;
  let source: HttpListingSource;

  beforeAll(async () => {
    server = createServer((req, res) => handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    source = new HttpListingSource({ baseUrl: `http://127.0.0.1:${port}`, requestTimeoutSeconds: 0.2 });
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

  it('answers not listed for a 404', async () => {
    handle = (_req, res) => res.writeHead(404).end('{"error":"not_found"}');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({ kind: 'NOT_LISTED' });
  });

  it('answers rate limited with the Retry-After seconds for a 429', async () => {
    handle = (_req, res) => res.writeHead(429, { 'retry-after': '3' }).end('{}');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 3 });
  });

  it('keeps a timeout as a failure with its reason', async () => {
    handle = () => undefined;

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({ kind: 'FAILED', failure: 'TIMEOUT' });
  });

  it('keeps an unreachable source as a failure with its reason', async () => {
    handle = (req) => req.socket.destroy();

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({ kind: 'FAILED', failure: 'UNREACHABLE' });
  });

  it('keeps an error status as a failure with its reason', async () => {
    handle = (_req, res) => res.writeHead(500).end('oops');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({ kind: 'FAILED', failure: 'ERROR_STATUS' });
  });

  it('keeps a body that is not JSON as a failure with its reason', async () => {
    handle = (_req, res) => res.writeHead(200).end('<html>maintenance</html>');

    expect(await source.fetch({ competitorId: 'acme-crm' })).toEqual({ kind: 'FAILED', failure: 'UNREADABLE' });
  });
});
