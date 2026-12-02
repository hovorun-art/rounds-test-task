import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingGenerator } from './generator.js';
import { FakeSource } from './fake-source.js';
import { SystemClock } from '@competitor-pulse/kernel';

const ID = 'competitor-00001';
const START = new Date('2026-12-01T23:58:00Z');
/** The second competitor-00007 answers 502, and the one 4 s later 500, as the generator test shows. */
const GATEWAY_FAILURE_AT = new Date(1_800_000_001_000);
/** The moment competitor-00007's tagline moves to its second revision. */
const TAGLINE_REVISION_2_AT = new Date(457_727_000);
const noFaults = { failureRate: 0, partialRate: 0, delistedRate: 0 };

let source: FakeSource | undefined;

async function aSource(
  p: { rate?: number; latencyMs?: number; start?: Date; speed?: number; faults?: Partial<ConstructorParameters<typeof ListingGenerator>[0]> } = {},
) {
  source = new FakeSource(
    {
      generator: new ListingGenerator({ ...noFaults, ...p.faults }),
      clock: new SystemClock({ start: p.start ?? START, speed: p.speed ?? 1 }),
    },
    { ratePerSecond: p.rate ?? 1000, latencyMs: p.latencyMs ?? 0 },
  );
  return source.listen({ port: 0 });
}

async function statusOf(url: string, path = `/listings/${ID}`): Promise<number> {
  return (await fetch(`${url}${path}`)).status;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(async () => {
  await source?.close();
  source = undefined;
  vi.useRealTimers();
});

describe('FakeSource', () => {
  it('A generated competitor answers with its listing', async () => {
    const url = await aSource({ faults: { formatVariants: false } });

    const response = await fetch(`${url}/listings/${ID}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: ID, title: expect.stringContaining('Competitor 00001') });
  });

  it('An id that is not generated answers 404', async () => {
    const url = await aSource();

    const response = await fetch(`${url}/listings/acme-crm`);

    expect(response.status).toBe(404);
  });

  it('A delisted competitor answers 404', async () => {
    const url = await aSource({ faults: { delistedRate: 1 } });

    const response = await fetch(`${url}/listings/${ID}`);

    expect(response.status).toBe(404);
  });

  it('A failing answer is the status and body the generator gives', async () => {
    const url = await aSource({ start: new Date(1_800_000_004_000), faults: { failureRate: 1 } });

    const response = await fetch(`${url}/listings/competitor-00007`);

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('{"error":"internal_error"}');
  });

  it('A bad gateway answer is an HTML page', async () => {
    const url = await aSource({ start: GATEWAY_FAILURE_AT, faults: { failureRate: 1 } });

    const response = await fetch(`${url}/listings/competitor-00007`);

    expect(response.status).toBe(502);
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(await response.text()).toBe('<html><body><h1>502 Bad Gateway</h1></body></html>');
  });

  it('A malformed percent-encoded id answers 404 and the source keeps running', async () => {
    const url = await aSource();

    const response = await fetch(`${url}/listings/%E0%A4%A`);

    expect(response.status).toBe(404);
    expect(await statusOf(url, '/health')).toBe(200);
  });

  it('Requests above the global rate answer 429', async () => {
    const url = await aSource({ rate: 2 });

    const first = await statusOf(url);
    const second = await statusOf(url);
    const third = await statusOf(url);

    expect([first, second, third]).toEqual([200, 200, 429]);
  });

  it('A request is served again once the bucket has refilled', async () => {
    const url = await aSource({ rate: 2 });
    await statusOf(url);
    await statusOf(url);
    await statusOf(url);

    vi.advanceTimersByTime(500);

    expect(await statusOf(url)).toBe(200);
  });

  it('A request is still limited just before the bucket has refilled', async () => {
    const url = await aSource({ rate: 2 });
    await statusOf(url);
    await statusOf(url);
    await statusOf(url);

    vi.advanceTimersByTime(499);

    expect(await statusOf(url)).toBe(429);
  });

  it('The bucket holds no more than one second of requests however long it was idle', async () => {
    const url = await aSource({ rate: 2 });

    vi.advanceTimersByTime(10_000);

    const statuses = [await statusOf(url), await statusOf(url), await statusOf(url)];
    expect(statuses).toEqual([200, 200, 429]);
  });

  it('A limited answer says to retry after a second at a fast rate', async () => {
    const url = await aSource({ rate: 2 });
    await statusOf(url);
    await statusOf(url);

    const limited = await fetch(`${url}/listings/${ID}`);

    expect(limited.headers.get('retry-after')).toBe('1');
  });

  it('A limited answer says to retry after two seconds at half a request a second', async () => {
    const url = await aSource({ rate: 0.5 });
    await statusOf(url);

    const limited = await fetch(`${url}/listings/${ID}`);

    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('2');
  });

  it('The clock runs faster than real time at a speed above one', async () => {
    const start = new Date(TAGLINE_REVISION_2_AT.getTime() - 30_000);
    const url = await aSource({ start, speed: 60, faults: { formatVariants: false } });

    vi.advanceTimersByTime(1000);

    const body = (await (await fetch(`${url}/listings/competitor-00007`)).json()) as { tagline: string };
    expect(body.tagline).toBe('Tagline 2 of Competitor 00007');
  });

  it('A request waits for the latency before it is answered', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const url = await aSource({ latencyMs: 1000 });
    let answered = false;
    const response = fetch(`${url}/listings/${ID}`).then((result) => {
      answered = true;
      return result;
    });
    await vi.waitFor(async () => expect(await (await fetch(`${url}/stats`)).json()).toMatchObject({ requests: 1 }));

    expect(answered).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    expect((await response).status).toBe(200);
  });

  it('The health route answers ok', async () => {
    const url = await aSource();

    const response = await fetch(`${url}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('An unknown route answers 404', async () => {
    const url = await aSource();

    expect(await statusOf(url, '/nothing')).toBe(404);
  });

  it('A request that is not a GET answers 404', async () => {
    const url = await aSource();

    const response = await fetch(`${url}/listings/${ID}`, { method: 'POST' });

    expect(response.status).toBe(404);
  });

  it('Unknown routes and requests that are not a GET are not counted', async () => {
    const url = await aSource();
    await fetch(`${url}/nothing`);
    await fetch(`${url}/listings/${ID}`, { method: 'POST' });

    const stats = await (await fetch(`${url}/stats`)).json();

    expect(stats).toEqual({ requests: 0, byStatus: {} });
  });

  it('Health and stats requests are not counted', async () => {
    const url = await aSource();
    await fetch(`${url}/health`);
    await fetch(`${url}/stats`);

    const stats = await (await fetch(`${url}/stats`)).json();

    expect(stats).toEqual({ requests: 0, byStatus: {} });
  });

  it('A rate limited request is counted', async () => {
    const url = await aSource({ rate: 1 });
    await statusOf(url);
    await statusOf(url);

    const stats = await (await fetch(`${url}/stats`)).json();

    expect(stats).toEqual({ requests: 2, byStatus: { '200': 1, '429': 1 } });
  });

  it('The listing follows the configured clock', async () => {
    const url = await aSource({ faults: { formatVariants: false } });

    const body = await (await fetch(`${url}/listings/${ID}`)).json();

    expect(body).toEqual({
      id: ID,
      title: 'Competitor 00001 r5415',
      tagline: 'Tagline 5416 of Competitor 00001',
      price: '$93/mo',
      description: 'Competitor 00001 description, revision 5416. Track leads & deals in one place.',
      renderedAt: '2026-12-01T23:58:00.000Z',
      requestId: expect.any(String),
      promoBanner: null,
      viewerCount: expect.any(Number),
      cache: expect.any(Object),
    });
  });

  it('Stats count the requests by status', async () => {
    const url = await aSource();
    await fetch(`${url}/listings/${ID}`);
    await fetch(`${url}/listings/acme-crm`);

    const stats = await (await fetch(`${url}/stats`)).json();

    expect(stats).toEqual({ requests: 2, byStatus: { '200': 1, '404': 1 } });
  });
});
