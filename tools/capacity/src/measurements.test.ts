import type { Client } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { Measurements, type MeasurementsParams } from './measurements.js';

const PLAN = { rows: [{ 'QUERY PLAN': 'Execution Time: 1 ms' }] };

interface Answers {
  minutes?: number[];
  perCompetitor?: { polls: number; competitors: number }[];
  total?: number;
  oldest?: number | null;
}

/** The database answers of one `measure()`, in the order it asks: only what a test cares about is spelled out. */
function aClient(answers: Answers = {}) {
  const client = mockDeep<Client>();
  const answer = (rows: object[]) => client.query.mockResolvedValueOnce({ rows } as never);
  answer([{ id: 'competitor-00001' }]);
  answer((answers.minutes ?? [300, 300, 300]).map((polls) => ({ polls })));
  answer(answers.perCompetitor ?? [{ polls: 3, competitors: 10 }]);
  answer([{ total: answers.total ?? 10 }]);
  answer([{ oldest: answers.oldest === undefined ? 1_800_000_000 : answers.oldest }]);
  answer([{ status: 'DONE', count: 4 }]);
  answer([{ count: 0 }]);
  for (let table = 0; table < 3; table += 1) {
    answer([{ rows: '1', data: '1', indexes: '1' }]);
  }
  answer([{ before: 7, after: 8 }]);
  for (let read = 0; read < 6; read += 1) {
    client.query.mockResolvedValueOnce(PLAN as never);
  }
  return client;
}

function stubFetch(apiStatuses: number[] = [200, 200, 200, 200, 200, 200]) {
  const fetchMock = vi.fn<typeof fetch>();
  fetchMock.mockResolvedValueOnce(Response.json({ requests: 450, byStatus: { '200': 450 } }));
  for (const status of apiStatuses) {
    fetchMock.mockResolvedValueOnce(new Response('[]', { status }));
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const aMeasurements = (client: Client, p: Partial<MeasurementsParams> = {}) =>
  new Measurements(
    { client },
    {
      startedAt: new Date('2026-12-01T23:58:00.000Z'),
      endedAt: new Date('2026-12-02T00:02:00.000Z'),
      midnight: new Date('2026-12-02T00:00:00.000Z'),
      retentionDays: 90,
      sourceRate: 5,
      sourceUrl: 'http://source',
      apiUrl: 'http://api',
      ...p,
    },
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Measurements', () => {
  it('drops the partial first and last minutes from the polls a minute', async () => {
    stubFetch();

    const run = await aMeasurements(aClient({ minutes: [5, 300, 310, 290, 7] })).measure();

    expect(run.pollsPerMinute).toEqual({ min: 290, mean: 300, max: 310 });
  });

  it('keeps the minutes when there are only two', async () => {
    stubFetch();

    const run = await aMeasurements(aClient({ minutes: [10, 20] })).measure();

    expect(run.pollsPerMinute).toEqual({ min: 10, mean: 15, max: 20 });
  });

  it('reports zero polls a minute when the run has no polls', async () => {
    stubFetch();

    const run = await aMeasurements(aClient({ minutes: [] })).measure();

    expect(run.pollsPerMinute).toEqual({ min: 0, mean: 0, max: 0 });
  });

  it('counts the competitors never polled', async () => {
    stubFetch();
    const perCompetitor = [
      { polls: 3, competitors: 6 },
      { polls: 2, competitors: 3 },
    ];

    const run = await aMeasurements(aClient({ total: 10, perCompetitor })).measure();

    expect(run.notPolled).toBe(1);
  });

  it('measures how long before the end the most overdue competitor was last polled', async () => {
    stubFetch();
    const lastPoll = new Date('2026-12-01T23:30:00.000Z').getTime() / 1000;

    const run = await aMeasurements(aClient({ oldest: lastPoll })).measure();

    expect(run.overdueSeconds).toBe(1920);
  });

  it('has no overdue time when nothing was polled', async () => {
    stubFetch();

    const run = await aMeasurements(aClient({ oldest: null })).measure();

    expect(run.overdueSeconds).toBeNaN();
  });

  it('gives the budget as the rate times the seconds of the run, rounded', async () => {
    stubFetch();
    const p = {
      startedAt: new Date('2026-12-02T00:00:00.000Z'),
      endedAt: new Date('2026-12-02T00:00:10.000Z'),
      sourceRate: 0.25,
    };

    const run = await aMeasurements(aClient(), p).measure();

    expect(run.requests).toEqual({ total: 450, byStatus: { '200': 450 }, budget: 3 });
  });

  it('reads the summaries of days before the retention cutoff, the midnight less the retention days', async () => {
    stubFetch();
    const client = aClient();

    await aMeasurements(client).measure();

    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('snapshot_created_at <'), ['2026-09-03T00:00:00.000Z']);
  });

  it('counts the summaries of the polls the run started, by the server clock of the poll, not the real time of the row', async () => {
    stubFetch();
    const client = aClient();

    await aMeasurements(client).measure();

    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('WHERE snapshot_created_at >='), [
      '2026-12-01T23:58:00.000Z',
    ]);
  });

  it('times the API under its /api prefix', async () => {
    const fetchMock = stubFetch();

    await aMeasurements(aClient()).measure();

    expect(fetchMock).toHaveBeenCalledWith('http://api/api/competitors');
    expect(fetchMock).toHaveBeenCalledWith('http://api/api/competitors/competitor-00001/snapshots');
  });

  it('fails when the API does not answer 2xx', async () => {
    stubFetch([404]);

    await expect(aMeasurements(aClient()).measure()).rejects.toThrow('GET http://api/api/competitors answered 404');
  });

  it('times the timeline as the server reads it: polled, from the kept days, a page of 100', async () => {
    stubFetch();
    const client = aClient();

    await aMeasurements(client).measure();

    expect(client.query).toHaveBeenCalledWith(
      expect.stringMatching(/EXPLAIN.*status = 'POLLED'.*created_at >= \$2::timestamp.*LIMIT 100/s),
      ['competitor-00001', '2026-09-03T00:00:00.000Z'],
    );
  });

  it("times the poll's lookup of a done LLM summary of a seeded pair", async () => {
    stubFetch();
    const client = aClient();

    await aMeasurements(client).measure();

    expect(client.query).toHaveBeenCalledWith(
      expect.stringMatching(/EXPLAIN.*before_state_id = \$1.*after_state_id = \$2.*status = 'DONE'.*source = 'LLM'/s),
      [7, 8],
    );
  });
});
