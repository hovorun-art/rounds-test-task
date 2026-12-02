import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ListingGenerator } from './generator.js';
import type { Clock } from '@competitor-pulse/kernel';

export interface FakeSourceDeps {
  generator: ListingGenerator;
  clock: Clock;
}

export interface FakeSourceParams {
  /** The global limit over every id: above it the answer is 429 with Retry-After. */
  ratePerSecond: number;
  /** Time before each answer, spread up to this value by the id and the time. */
  latencyMs: number;
}

const LISTING_PATH = /^\/listings\/([^/]+)$/;
const GENERATED_ID = /^competitor-\d+$/;

/** The listing source of a capacity run: it answers `GET /listings/:id` from the generator at the configured clock. */
export class FakeSource {
  private readonly server: Server;
  private tokens: number;
  private refilledAt = Date.now();
  private requests = 0;
  private readonly byStatus: Record<string, number> = {};

  constructor(
    private readonly d: FakeSourceDeps,
    private readonly p: FakeSourceParams,
  ) {
    this.tokens = Math.max(1, p.ratePerSecond);
    this.server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      const listing = LISTING_PATH.exec(path);
      const id = listing ? this.decode(listing[1]!) : null;
      if (req.method === 'GET' && id !== null) {
        this.handleListing(res, id);
      } else if (req.method === 'GET' && path === '/stats') {
        this.send(res, 200, { requests: this.requests, byStatus: this.byStatus }, {}, false);
      } else if (req.method === 'GET' && path === '/health') {
        this.send(res, 200, { ok: true }, {}, false);
      } else {
        this.send(res, 404, { error: 'not_found' }, {}, false);
      }
    });
  }

  /** Listens and resolves to the base URL. */
  listen(req: { port: number }): Promise<string> {
    return new Promise((resolve) => {
      this.server.listen(req.port, () => resolve(`http://127.0.0.1:${(this.server.address() as AddressInfo).port}`));
    });
  }

  close(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /** The id as the path spells it, or null when the path is not valid percent-encoding. */
  private decode(segment: string): string | null {
    try {
      return decodeURIComponent(segment);
    } catch {
      return null;
    }
  }

  private handleListing(res: ServerResponse, id: string): void {
    this.requests += 1;
    const retryAfter = this.takeToken();
    if (retryAfter > 0) {
      this.send(res, 429, { error: 'rate_limited' }, { 'retry-after': String(retryAfter) });
      return;
    }
    const seconds = Math.floor(this.d.clock.now().getTime() / 1000);
    const delay = Math.floor(this.d.generator.unit(id, 'latency', seconds) * this.p.latencyMs);
    setTimeout(() => this.answer(res, id, seconds), delay);
  }

  private answer(res: ServerResponse, id: string, seconds: number): void {
    const answer = GENERATED_ID.test(id) ? this.d.generator.answer(id, seconds) : ({ kind: 'not-listed' } as const);
    if (answer.kind === 'listing') {
      this.send(res, 200, answer.body);
    } else if (answer.kind === 'failure') {
      this.send(res, answer.status, answer.body);
    } else {
      this.send(res, 404, { error: 'not_found' });
    }
  }

  /** Seconds to wait for a token of the bucket, 0 when one was taken. */
  private takeToken(): number {
    const now = Date.now();
    const rate = this.p.ratePerSecond;
    this.tokens = Math.min(Math.max(1, rate), this.tokens + ((now - this.refilledAt) / 1000) * rate);
    this.refilledAt = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 0;
    }
    return Math.max(1, Math.ceil((1 - this.tokens) / rate));
  }

  private send(res: ServerResponse, status: number, body: object | string, headers: Record<string, string> = {}, counted = true) {
    if (counted) {
      this.byStatus[status] = (this.byStatus[status] ?? 0) + 1;
    }
    res.writeHead(status, { 'content-type': typeof body === 'string' && body.startsWith('<') ? 'text/html' : 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  }
}
