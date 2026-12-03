import { CompetitorListSchema } from '@competitor-pulse/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_INTERVAL_SECONDS, ServerUnderTest } from './server-under-test.js';

const NEW_TAGLINE = 'The CRM that closes deals';
/** The longest pause after a first failure (LLM_BACKOFF_SECONDS, 60 by default, before the jitter shortens it). */
const LLM_BACKOFF_MAX_SECONDS_OF_FIRST_RETRY = 60;

describe('LLM change summary', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  beforeEach(async () => {
    await server.emptyDatabase();
    server.resetPolling();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A competitor with a first poll and a second one that changed its tagline to a text never seen before. */
  async function trackWithNewTagline(): Promise<void> {
    await server.track('acme-crm');
    await server.pollOnce({ answer: server.listed() });
    await server.pollOnce({ answer: server.listed({ tagline: NEW_TAGLINE }) });
  }

  /** The competitor's listing goes back to the first tagline, then to the new one again: the pair repeats. */
  async function repeatThePair(): Promise<void> {
    await server.pollOnce({ answer: server.listed() });
    await server.pollOnce({ answer: server.listed({ tagline: NEW_TAGLINE }) });
  }

  /** The LLM answers the next call with `text`, and the summarizer takes the waiting summaries. */
  async function summarizeAs(text: string): Promise<void> {
    server.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text, cutOff: false });
    await server.summarize();
  }

  describe('summaries never cost a poll', () => {
    it('LLM down, polls stored', async () => {
      await trackWithNewTagline();
      server.llm.complete.mockResolvedValueOnce({ kind: 'FAILED' });
      await server.summarize();

      await server.pollOnce({ answer: server.listed({ tagline: 'Closing deals, faster' }) });

      const [newest, changed] = await server.pollsOf('acme-crm');
      expect(newest).toMatchObject({ outcome: 'LISTED', listing: { tagline: 'Closing deals, faster' } });
      expect(changed).toMatchObject({ listing: { tagline: NEW_TAGLINE }, summary: null, summaryStatus: 'PENDING' });
    });
  });

  describe('summaries by the LLM and by code', () => {
    it('Usable answer is the summary', async () => {
      await trackWithNewTagline();

      await summarizeAs(' The tagline now stresses closing deals. ');

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({
        summary: 'The tagline now stresses closing deals.',
        summarySource: 'LLM',
        summaryStatus: 'DONE',
        changes: null,
      });
      expect(server.llm.complete).toHaveBeenCalledTimes(1);
      expect(server.llm.complete).toHaveBeenCalledWith({
        system: expect.any(String),
        user: expect.stringContaining('CRM for small teams'),
      });
      expect(server.llm.complete).toHaveBeenCalledWith({
        system: expect.any(String),
        user: expect.stringContaining(NEW_TAGLINE),
      });
    });

    it('Price change by code', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });

      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({
        summary: 'Price changed from $49/mo to $59/mo.',
        summarySource: 'CODE',
        summaryStatus: 'DONE',
        changes: ['PRICE_CHANGED'],
      });
      expect(server.llm.complete).not.toHaveBeenCalled();
    });

    it('Unusable answer ends without a summary', async () => {
      await trackWithNewTagline();
      server.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text: '   ', cutOff: false });

      await server.summarize();

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({ summary: null, summaryStatus: 'UNUSABLE' });
    });

    it('Retry after a failure', async () => {
      await trackWithNewTagline();
      server.llm.complete.mockResolvedValueOnce({ kind: 'FAILED' });
      await server.summarize();
      server.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text: 'A bolder tagline.', cutOff: false });
      server.advanceTime({ seconds: LLM_BACKOFF_MAX_SECONDS_OF_FIRST_RETRY });

      await server.summarize();

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({ summary: 'A bolder tagline.', summaryStatus: 'DONE' });
      expect(server.llm.complete).toHaveBeenCalledTimes(2);
    });
  });

  describe('the same change reuses its summary', () => {
    it('A repeated pair reuses the text', async () => {
      await trackWithNewTagline();
      await summarizeAs('Tagline now B');

      await repeatThePair();

      const [repeated] = await server.pollsOf('acme-crm');
      expect(repeated).toMatchObject({ summary: 'Tagline now B', summarySource: 'LLM', summaryStatus: 'DONE', changes: null });
      expect(server.llm.complete).toHaveBeenCalledTimes(1);
    });

    it('A waiting pair is not reused', async () => {
      await trackWithNewTagline();

      await repeatThePair();

      const [repeated] = await server.pollsOf('acme-crm');
      expect(repeated).toMatchObject({ summary: null, summaryStatus: 'PENDING' });
    });

    it('No reuse across competitors', async () => {
      await trackWithNewTagline();
      await summarizeAs('Tagline now B');
      // Each poll tick answers one fetch, so only one competitor is tracked at a time.
      await server.delete('/api/competitors/acme-crm');
      await server.track('orbit-hr');
      await server.pollOnce({ answer: server.listed() });

      await server.pollOnce({ answer: server.listed({ tagline: NEW_TAGLINE }) });

      const [changed] = await server.pollsOf('orbit-hr');
      expect(changed).toMatchObject({ summary: null, summaryStatus: 'PENDING' });
    });

    it('An unusable answer is not reused', async () => {
      await trackWithNewTagline();
      await summarizeAs('   ');

      await repeatThePair();

      const [repeated] = await server.pollsOf('acme-crm');
      expect(repeated).toMatchObject({ summary: null, summaryStatus: 'PENDING' });
    });
  });

  describe('return by code', () => {
    it('Return by code: compares with the last listed poll before the delisting', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      await server.pollOnce({ answer: server.listed() });

      const [back] = await server.pollsOf('acme-crm');
      expect(back).toMatchObject({ summary: 'Listed again.', summarySource: 'CODE', summaryStatus: 'DONE', changes: ['BACK'] });
      expect(server.llm.complete).not.toHaveBeenCalled();
    });

    it('Listed again with a new price', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed({ price: '$49/mo' }) });
      await server.pollOnce({ answer: { kind: 'NOT_LISTED' } });

      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      const [back] = await server.pollsOf('acme-crm');
      expect(back).toMatchObject({ summary: 'Listed again. Price changed from $49/mo to $59/mo.', summarySource: 'CODE' });
    });
  });

  describe('a server with a daily cap of one call', () => {
    let capped: ServerUnderTest;

    // Starting a server takes a fresh PostgreSQL, longer than a test may take.
    beforeAll(async () => {
      capped = await ServerUnderTest.start({ env: { LLM_DAILY_CAP: '1' } });
    }, 60_000);

    afterAll(() => capped.stop());

    it('Reuse at the cap', async () => {
      await capped.track('acme-crm');
      await capped.pollOnce({ answer: capped.listed() });
      await capped.pollOnce({ answer: capped.listed({ tagline: NEW_TAGLINE }) });
      capped.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text: 'Tagline now B', cutOff: false });
      await capped.summarize();
      await capped.pollOnce({ answer: capped.listed() });
      await capped.summarize();

      await capped.pollOnce({ answer: capped.listed({ tagline: NEW_TAGLINE }) });

      const [repeated, back] = await capped.pollsOf('acme-crm');
      expect(back).toMatchObject({ summary: null, summaryStatus: 'PENDING' });
      expect(repeated).toMatchObject({ summary: 'Tagline now B', summaryStatus: 'DONE' });
      expect(capped.llm.complete).toHaveBeenCalledTimes(1);
    });
  });

  describe('removed competitors wait', () => {
    it('Removed competitor waits', async () => {
      await trackWithNewTagline();
      await server.delete('/api/competitors/acme-crm');

      await server.summarize();

      expect(server.llm.complete).not.toHaveBeenCalled();
    });

    it('Re-added competitor resumes', async () => {
      await trackWithNewTagline();
      await server.delete('/api/competitors/acme-crm');
      await server.track('acme-crm');
      server.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text: 'A bolder tagline.', cutOff: false });

      await server.summarize();

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({ summary: 'A bolder tagline.', summaryStatus: 'DONE' });
    });
  });

  describe('the list', () => {
    it('The last change of each competitor', async () => {
      await trackWithNewTagline();
      await server.track('orbit-hr');
      server.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text: 'A bolder tagline.', cutOff: false });
      await server.summarize();

      const response = await server.get('/api/competitors');

      expect(response.status).toBe(200);
      const [acme, orbit] = CompetitorListSchema.parse(await response.json());
      expect(acme?.lastChange).toMatchObject({
        summary: 'A bolder tagline.',
        summarySource: 'LLM',
        summaryStatus: 'DONE',
        changes: null,
      });
      expect(orbit?.lastChange).toBeNull();
    });
  });

  describe('run with the app', () => {
    let running: ServerUnderTest;

    // Starting a server takes a fresh PostgreSQL, longer than a test may take.
    beforeAll(async () => {
      running = await ServerUnderTest.start({ autoStart: true });
    }, 60_000);

    afterAll(() => running.stop());

    it('The summarizer starts with the app and stops when it closes', async () => {
      running.listingSource.fetch.mockResolvedValueOnce(running.listed());
      await running.track('acme-crm');
      await vi.waitFor(() => expect(running.listingSource.fetch).toHaveBeenCalledTimes(1), { timeout: 5000 });
      running.listingSource.fetch.mockResolvedValueOnce(running.listed({ tagline: NEW_TAGLINE }));
      running.llm.complete.mockResolvedValueOnce({ kind: 'ANSWER', text: 'A bolder tagline.', cutOff: false });
      running.advanceTime({ seconds: POLL_INTERVAL_SECONDS + 1 });

      await vi.waitFor(async () => expect((await running.pollsOf('acme-crm'))[0]).toMatchObject({ summaryStatus: 'DONE' }), {
        timeout: 10_000,
      });

      await running.stop();
      expect(running.llm.complete).toHaveBeenCalledTimes(1);
    }, 30_000); // stopping it also stops its PostgreSQL
  });
});
