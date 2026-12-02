import type { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { ListingGenerator } from './generator.js';
import { Seeder, type SeederParams } from './seeder.js';

const generator = new ListingGenerator();
const ID = 'competitor-00001';
const FROM = new Date('2026-12-01T00:00:00.000Z');
const ONE_COMPETITOR_ONE_DAY = {
  competitors: 1,
  from: FROM,
  until: new Date('2026-12-01T06:00:00.000Z'),
  cycleSeconds: 10,
};

const aSeeder = (client: Client, p: Partial<SeederParams> = {}) =>
  new Seeder({ client, generator }, { ...ONE_COMPETITOR_ONE_DAY, ...p });

/**
 * The database answers of a seed over `days` days, in the order the seeder asks; with `failOn: 'polls'` the polls
 * insert of the first day fails.
 */
function aClient(options: { days?: number; used?: boolean; failOn?: string } = {}) {
  const client = mockDeep<Client>();
  const answer = (rows: object[], rowCount = 0) => client.query.mockResolvedValueOnce({ rows, rowCount } as never);
  answer([{ used: options.used ?? false }]);
  if (options.used) {
    return client;
  }
  for (let step = 0; step < 6; step += 1) {
    answer([]); // time zone, competitors, states, state sequence, params table and its rows
  }
  for (let day = 0; day < (options.days ?? 1); day += 1) {
    answer([]); // BEGIN
    answer([]); // the partition
    answer([{ last: '0' }]);
    if (options.failOn === 'polls') {
      client.query.mockRejectedValueOnce(new Error('disk full'));
      answer([]); // ROLLBACK
      return client;
    }
    answer([], 2); // polls
    answer([], 1); // summaries
    answer([]); // polls sequence
    answer([]); // COMMIT
  }
  for (let table = 0; table < 4; table += 1) {
    answer([]); // ANALYZE
  }
  return client;
}

type Call = [sql: string, params?: unknown[]];
const callsOf = (client: Client) => (client.query as unknown as Mock).mock.calls as Call[];
const sqlOf = (client: Client) => callsOf(client).map(([sql]) => sql);
const callsWith = (client: Client, fragment: string) => callsOf(client).filter(([sql]) => sql.includes(fragment));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Seeder', () => {
  it('refuses a database that has any competitor row and sends nothing else', async () => {
    const client = aClient({ used: true });

    await expect(aSeeder(client).run()).rejects.toThrow('The database has competitor rows');

    expect(sqlOf(client)).toEqual(['SELECT EXISTS (SELECT 1 FROM competitors) AS used']);
  });

  it('rolls the day back and does not commit when its polls fail', async () => {
    const client = aClient({ failOn: 'polls' });

    await expect(aSeeder(client).run()).rejects.toThrow('disk full');

    expect(sqlOf(client)).toContain('ROLLBACK');
    expect(sqlOf(client)).not.toContain('COMMIT');
  });

  it('makes one partition for each day, named by its date', async () => {
    const client = aClient({ days: 2 });

    await aSeeder(client, { until: new Date('2026-12-02T06:00:00.000Z') }).run();

    const partitions = sqlOf(client).filter((sql) => sql.includes('CREATE TABLE IF NOT EXISTS'));
    expect(partitions).toEqual([
      `CREATE TABLE IF NOT EXISTS "snapshots_2026_12_01" PARTITION OF snapshots FOR VALUES FROM ('2026-12-01T00:00:00.000Z') TO ('2026-12-02T00:00:00.000Z')`,
      `CREATE TABLE IF NOT EXISTS "snapshots_2026_12_02" PARTITION OF snapshots FOR VALUES FROM ('2026-12-02T00:00:00.000Z') TO ('2026-12-03T00:00:00.000Z')`,
    ]);
  });

  it('polls a full day, and the last day only up to the end of the seed', async () => {
    const client = aClient({ days: 2 });

    await aSeeder(client, { until: new Date('2026-12-02T06:00:00.000Z') }).run();

    const stops = callsWith(client, 'INSERT INTO snapshots').map(([, params]) => params![1]);
    expect(stops).toEqual(['2026-12-02T00:00:00.000Z', '2026-12-02T06:00:00.000Z']);
  });

  it('gives the SQL the timing the generator has, so a poll takes the generator state of its time', async () => {
    const client = aClient();

    await aSeeder(client).run();

    const [, states] = callsWith(client, 'INSERT INTO listing_states')[0]!;
    const [stateIds, titles] = [states![0] as number[], states![3] as string[]];
    const [, timings] = callsWith(client, 'INSERT INTO seed_competitors')[0]!;
    const [periods, phases, firstVersions, firstStateIds] = [2, 3, 4, 5].map((column) => timings![column] as number[]) as [
      number[],
      number[],
      number[],
      number[],
    ];
    const seconds = Math.floor(FROM.getTime() / 1000) + 5 * 3600;
    // The SQL: version = (sec + phase) / period, state id = first_state_id + (version - first_version).
    const version = Math.floor((seconds + phases[0]!) / periods[0]!);
    const stateId = firstStateIds[0]! + (version - firstVersions[0]!);
    expect(titles[stateIds.indexOf(stateId)]).toBe(generator.listing(ID, generator.versionAt(ID, seconds)).title);
  });
});
