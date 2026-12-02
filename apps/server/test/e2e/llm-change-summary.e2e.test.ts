import { CompetitorListSchema } from '@competitor-pulse/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANGE_CLASSIFIER, type ChangeClassifier } from '../../src/domain/summary/change-classifier.js';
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

  /** The classification of the next poll throws, so its change is stored with its summary pending and no source. */
  function leaveNextChangeUnclassified(): void {
    const classifier = server.provider<ChangeClassifier>(CHANGE_CLASSIFIER);
    vi.spyOn(classifier, 'classify').mockImplementationOnce(() => {
      throw new Error('classification failed');
    });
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

  describe('stored changes are summarized', () => {
    it('Stored change gets a summary by the LLM', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      leaveNextChangeUnclassified();
      await server.pollOnce({ answer: server.listed({ tagline: NEW_TAGLINE }) });
      server.llm.complete.mockResolvedValueOnce({
        kind: 'ANSWER',
        text: ' The tagline now stresses closing deals. ',
        cutOff: false,
      });

      await server.summarize();

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({
        summary: 'The tagline now stresses closing deals.',
        summaryStatus: 'DONE',
        changes: null,
      });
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
      expect(changed).toMatchObject({ summary: null, summaryStatus: 'DONE', changes: ['PRICE_CHANGED'] });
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

    it('Stored change gets a summary by code', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      leaveNextChangeUnclassified();
      await server.pollOnce({ answer: server.listed({ price: '$59/mo' }) });

      await server.summarize();

      const [changed] = await server.pollsOf('acme-crm');
      expect(changed).toMatchObject({ summary: null, summaryStatus: 'DONE', changes: ['PRICE_CHANGED'] });
      expect(server.llm.complete).not.toHaveBeenCalled();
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
      expect(acme?.lastChange).toMatchObject({ summary: 'A bolder tagline.', summaryStatus: 'DONE', changes: null });
      expect(orbit?.lastChange).toBeNull();
    });
  });

  describe('run with the app', () => {
    let running: ServerUnderTest;

    // Starting a server takes a fresh PostgreSQL, longer than a test may take.
    beforeAll(async () => {
      running = await ServerUnderTest.start({ autoStart: true });
    }, 60_000);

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
