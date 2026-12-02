import { afterEach, describe, expect, it } from 'vitest';
import { ListingGenerator } from './generator.js';
import { FakeSource } from './fake-source.js';
import { VirtualClock } from './virtual-clock.js';

const ID = 'competitor-00001';
const START = new Date('2026-12-01T23:58:00Z');
const noFaults = { failureRate: 0, partialRate: 0, delistedRate: 0 };

let source: FakeSource | undefined;

async function aSource(p: { rate?: number; faults?: Partial<ConstructorParameters<typeof ListingGenerator>[0]> } = {}) {
  source = new FakeSource(
    {
      generator: new ListingGenerator({ ...noFaults, ...p.faults }),
      clock: new VirtualClock({ start: START, speed: 1 }),
    },
    { ratePerSecond: p.rate ?? 1000, latencyMs: 0 },
  );
  return source.listen({ port: 0 });
}

afterEach(async () => {
  await source?.close();
  source = undefined;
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

  it('A failing answer is a 5xx', async () => {
    const url = await aSource({ faults: { failureRate: 1 } });

    const response = await fetch(`${url}/listings/${ID}`);

    expect(response.status).toBeGreaterThanOrEqual(500);
  });

  it('Requests above the global rate answer 429 with Retry-After', async () => {
    const url = await aSource({ rate: 2 });

    const statuses = await Promise.all([1, 2, 3].map(async () => (await fetch(`${url}/listings/${ID}`)).status));

    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
    const limited = await fetch(`${url}/listings/${ID}`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('1');
  });

  it('The listing follows the configured clock', async () => {
    const url = await aSource({ faults: { formatVariants: false } });
    const generator = new ListingGenerator(noFaults);
    const seconds = Math.floor(START.getTime() / 1000);

    const body = (await (await fetch(`${url}/listings/${ID}`)).json()) as { title: string };

    const expected = generator.listing(ID, generator.versionAt(ID, seconds)).title;
    expect(body.title.replace(/\s+/g, ' ').trim()).toBe(expected);
  });

  it('Stats count the requests by status', async () => {
    const url = await aSource();
    await fetch(`${url}/listings/${ID}`);
    await fetch(`${url}/listings/acme-crm`);

    const stats = await (await fetch(`${url}/stats`)).json();

    expect(stats).toEqual({ requests: 2, byStatus: { '200': 1, '404': 1 } });
  });
});
