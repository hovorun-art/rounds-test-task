import { CompetitorListSchema } from '@competitor-pulse/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANGE_CLASSIFIER, type ChangeClassifier } from '../../src/domain/summary/change-classifier.js';
import { ServerUnderTest } from './server-under-test.js';

const NEW_TAGLINE = 'The CRM that closes deals';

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
  function failNextClassification(): void {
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

      const [changed, first] = await server.pollsOf('acme-crm');
      expect(first).toMatchObject({ outcome: 'LISTED', changed: false, summaryStatus: null });
      expect(changed).toMatchObject({
        outcome: 'LISTED',
        changed: true,
        listing: { tagline: NEW_TAGLINE },
        summary: null,
        summaryStatus: 'PENDING',
        changes: null,
      });
      expect(server.llm.complete).toHaveBeenCalledTimes(1);
    });
  });

  describe('stored changes are summarized', () => {
    it('Stored change gets a summary by the LLM', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      failNextClassification();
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
    });

    it('Stored change gets a summary by code', async () => {
      await server.track('acme-crm');
      await server.pollOnce({ answer: server.listed() });
      failNextClassification();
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

    it('A re-added competitor resumes', async () => {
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
});
