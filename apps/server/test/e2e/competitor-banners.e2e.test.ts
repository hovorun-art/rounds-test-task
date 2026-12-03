import { BannerListSchema, type BannerList } from '@competitor-pulse/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BANNER_REPOSITORY, type BannerRepository } from '../../src/domain/banner/banner-repository.js';
import { ServerUnderTest } from './server-under-test.js';

describe('competitor banners', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(async () => {
    await server.emptyDatabase();
    server.resetPolling();
  });

  async function bannersOf(id: string): Promise<BannerList> {
    const response = await server.get(`/api/competitors/${id}/banners`);
    expect(response.status).toBe(200);
    return BannerListSchema.parse(await response.json());
  }

  it('A new banner is kept', async () => {
    await server.track('acme-crm');

    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });

    expect(await bannersOf('acme-crm')).toEqual([
      { text: 'Spring sale', lastSeenAt: expect.any(String) },
    ]);
  });

  it('A banner seen again moves its last-seen time', async () => {
    await server.track('acme-crm');
    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });
    const [first] = await bannersOf('acme-crm');

    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });

    const banners = await bannersOf('acme-crm');
    expect(banners).toHaveLength(1);
    expect(Date.parse(banners[0]!.lastSeenAt)).toBeGreaterThan(Date.parse(first!.lastSeenAt));
  });

  it('A banner is not a change', async () => {
    await server.track('acme-crm');
    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });

    await server.pollOnce({ answer: server.listed({ promoBanner: 'Webinar Thursday' }) });
    await server.summarize();

    const [newest] = await server.pollsOf('acme-crm');
    expect(newest).toMatchObject({ changed: false, summaryStatus: null });
    expect(server.llm.complete).not.toHaveBeenCalled();
    expect(await bannersOf('acme-crm')).toHaveLength(2);
  });

  it('Banners newest first', async () => {
    await server.track('acme-crm');
    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });
    await server.pollOnce({ answer: server.listed({ promoBanner: 'Webinar Thursday' }) });

    const banners = await bannersOf('acme-crm');

    expect(banners.map((banner) => banner.text)).toEqual(['Webinar Thursday', 'Spring sale']);
  });

  it('Older banners are left out', async () => {
    await server.track('acme-crm');
    // The read uses the real clock and a poll sees banners at the polling clock (never behind it), so no route can
    // store a banner seen 25 hours ago: it goes in through the repository.
    await server.provider<BannerRepository>(BANNER_REPOSITORY).create({
      competitorId: 'acme-crm',
      text: 'Black Friday',
      lastSeenAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });

    const banners = await bannersOf('acme-crm');

    expect(banners.map((banner) => banner.text)).toEqual(['Spring sale']);
  });

  it('No banners', async () => {
    await server.track('acme-crm');
    await server.pollOnce({ answer: server.listed({ promoBanner: null }) });

    expect(await bannersOf('acme-crm')).toEqual([]);
  });

  it('Banners of another competitor are left out', async () => {
    await server.track('orbit-hr');
    await server.pollOnce({ answer: server.listed({ promoBanner: 'Spring sale' }) });
    await server.track('acme-crm');

    expect(await bannersOf('acme-crm')).toEqual([]);
  });

  it('Banners of an id not tracked', async () => {
    const response = await server.get('/api/competitors/ferry-pay/banners');

    await server.expectErrorBody(response, 404, 'NOT_FOUND');
  });
});
