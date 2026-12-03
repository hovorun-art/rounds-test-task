import 'reflect-metadata';
import {
  ErrorBodySchema,
  HealthResponseSchema,
  type FailureReason,
  type PollOutcome,
  type Snapshot,
  SnapshotListSchema,
} from '@competitor-pulse/contracts';
import { NestServiceBootstrap, PinoLogger, ZodConfigLoader } from '@competitor-pulse/service-kit';
import type { INestApplication } from '@nestjs/common';
import { expect } from 'vitest';
import { mockDeep, mockReset, type DeepMockProxy } from 'vitest-mock-extended';
import { AppModule } from '../../src/app/app.module.js';
import { PRISMA_CLIENT } from '../../src/app/database/database.module.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { ServerConfigSchema } from '../../src/app/server.config.js';
import { POLLING_LOOP, type PollingLoop } from '../../src/domain/polling/polling-loop.js';
import type { FetchListingSourceResponse, ListingSource } from '../../src/domain/listing/listing-source.js';
import { SUMMARIZER_LOOP, type SummarizerLoop } from '../../src/domain/summary/summarizer-loop.js';
import type { LlmClient } from '../../src/domain/llm/llm-client.js';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../src/domain/snapshot/snapshot-repository.js';
import { MigratedDatabase } from '../migrated-database.js';

/** The polling interval of the server under test; `advanceTime` moves the loop's clock past it. */
export const POLL_INTERVAL_SECONDS = 60;
/** The poll deadline and stuck margin of the server under test (the defaults of the config). */
export const POLL_DEADLINE_SECONDS = 120;
export const POLL_STUCK_MARGIN_SECONDS = 30;
/** Listed polls in a row that lack a field before it counts as removed. */
export const PARTIAL_REMOVAL_POLLS = 2;

export class ServerUnderTest {
  /** The listing source, mocked at its port: tests stub its answers and read the requests it got. */
  readonly listingSource: DeepMockProxy<ListingSource> = mockDeep<ListingSource>();
  /** The LLM, mocked at its port: tests stub its answers and read the calls it got. */
  readonly llm: DeepMockProxy<LlmClient> = mockDeep<LlmClient>();
  private clockOffsetMs = 0;
  /** The day partitions `seedPoll` already made: they outlive `emptyDatabase`, which only empties the tables. */
  private readonly madeDays = new Set<string>();
  private app!: INestApplication;
  private baseUrl!: string;
  private stopped = false;

  private constructor(private readonly database: MigratedDatabase) {}

  /**
   * Starts a fresh PostgreSQL, migrates it with the app's migrations and starts the server the way main.ts does,
   * with a mocked listing source, a mocked LLM, and a polling loop that only runs when a test calls `tick` (unless
   * `autoStart` is true: then it runs with the app, as in production) and a summarizer loop that only runs when a
   * test calls `summarize` (unless `autoStart` is true); their clock is the real one plus what `advanceTime` added (it only moves forward).
   * `env` sets config values on top of the test defaults.
   */
  static async start(req: { autoStart?: boolean; env?: Record<string, string> } = {}): Promise<ServerUnderTest> {
    const database = await MigratedDatabase.start();
    const config = new ZodConfigLoader({
      env: {
        DATABASE_URL: database.url,
        LISTING_SOURCE_BASE_URL: 'http://127.0.0.1:1',
        LLM_BASE_URL: 'http://127.0.0.1:1',
        LLM_API_KEY: 'test-key',
        LLM_MODEL: 'test-model',
        POLL_INTERVAL_SECONDS: String(POLL_INTERVAL_SECONDS),
        POLL_DEADLINE_SECONDS: String(POLL_DEADLINE_SECONDS),
        POLL_STUCK_MARGIN_SECONDS: String(POLL_STUCK_MARGIN_SECONDS),
        PARTIAL_REMOVAL_POLLS: String(PARTIAL_REMOVAL_POLLS),
        SOURCE_REQUESTS_PER_SECOND: '1000',
        LLM_CALLS_PER_MINUTE: '6000000',
        LLM_TICK_SECONDS: '1',
        ...req.env,
      },
    }).load({ schema: ServerConfigSchema });

    const server = new ServerUnderTest(database);
    server.app = await new NestServiceBootstrap().create({
      module: AppModule.register({
        config,
        polling: {
          listingSource: server.listingSource,
          clock: { now: () => server.pollingNow() },
          autoStart: req.autoStart ?? false,
        },
        summary: {
          llmClient: server.llm,
          clock: { now: () => server.pollingNow() },
          autoStart: req.autoStart ?? false,
        },
      }),
      logger: new PinoLogger({ level: 'silent' }),
    });
    await server.app.listen(0, '127.0.0.1');
    server.baseUrl = await server.app.getUrl();
    return server;
  }

  /** Stops the server and its PostgreSQL; a second call does nothing, so a test may stop it and `afterAll` again. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    await this.app.close();
    await this.database.stop();
  }

  /** Empties every table the migrations made, so each test starts from an empty database. */
  emptyDatabase(): Promise<void> {
    return this.database.empty();
  }

  /**
   * Forgets the listing source's and the LLM's stubs and calls, and moves the clock past the interval: the polling
   * loop keeps its schedule in memory across tests, so a competitor of an earlier test is due again. The clock is never
   * moved back (the loops keep their request spacing).
   */
  resetPolling(): void {
    mockReset(this.listingSource);
    mockReset(this.llm);
    this.advanceTime({ seconds: POLL_INTERVAL_SECONDS + 1 });
  }

  /** Moves the polling clock forward; the polls already made keep their times. */
  advanceTime(req: { seconds: number }): void {
    this.clockOffsetMs += req.seconds * 1000;
  }

  /** One pass of the polling loop; resolves when the polls it started are done. */
  tick(): Promise<void> {
    return this.provider<PollingLoop>(POLLING_LOOP).tick();
  }

  /** One pass of the summarizer loop, a second later than the last; resolves when the summaries it took are done. */
  summarize(): Promise<void> {
    this.advanceTime({ seconds: 1 });
    return this.provider<SummarizerLoop>(SUMMARIZER_LOOP).tick();
  }

  /** Makes the next poll of the competitor end with the answer, runs it, and moves the clock past the interval. */
  async pollOnce(req: { answer: FetchListingSourceResponse }): Promise<void> {
    this.listingSource.fetch.mockResolvedValueOnce(req.answer);
    await this.tick();
    this.advanceTime({ seconds: POLL_INTERVAL_SECONDS + 1 });
  }

  /** A listing answer: a complete listing with the given fields replaced. */
  listed(fields: Record<string, unknown> = {}): FetchListingSourceResponse {
    return {
      kind: 'LISTED',
      raw: {
        title: 'Acme CRM',
        tagline: 'CRM for small teams',
        description: 'Tracks deals and contacts.',
        price: '$49/mo',
        requestId: 'r-1',
        ...fields,
      },
    };
  }

  /** The polls of a competitor as the timeline route answers them. */
  async pollsOf(id: string, query = ''): Promise<Snapshot[]> {
    const response = await this.get(`/api/competitors/${id}/snapshots${query}`);
    expect(response.status).toBe(200);
    return SnapshotListSchema.parse(await response.json());
  }

  /** Stores a finished poll (not listed unless told otherwise) that no route can make at that time. */
  async seedPoll(req: {
    competitorId: string;
    fetchedAt: Date;
    outcome?: PollOutcome;
    failure?: FailureReason;
  }): Promise<void> {
    const snapshots = this.provider<SnapshotRepository>(SNAPSHOT_REPOSITORY);
    // The poll started when it finished: the timeline pages by finish time and bounds its read by start time.
    const day = req.fetchedAt.toISOString().slice(0, 10);
    if (!this.madeDays.has(day)) {
      await this.database.addDays([day]);
      this.madeDays.add(day);
    }
    const poll = (await snapshots.create({ competitorId: req.competitorId, startedAt: req.fetchedAt }))!;
    await snapshots.update({
      where: { id: poll.id, status: 'POLLING' },
      data: {
        status: 'POLLED',
        fetchedAt: req.fetchedAt,
        outcome: req.outcome ?? 'NOT_LISTED',
        failure: req.failure ?? null,
        stateId: null,
        changed: false,
        missing: [],
      },
    });
  }

  /** Stores a poll that is still in progress, started now by the polling clock. */
  async seedPollInProgress(req: { competitorId: string }): Promise<void> {
    await this.provider<SnapshotRepository>(SNAPSHOT_REPOSITORY).create({
      competitorId: req.competitorId,
      startedAt: this.pollingNow(),
    });
  }

  /** Whether the day partition of the polls for the UTC day (`YYYY-MM-DD`) exists. */
  async hasDayPartition(day: string): Promise<boolean> {
    const partition = `snapshots_${day.replaceAll('-', '_')}`;
    const [row] = await this.provider<PrismaClient>(PRISMA_CLIENT).$queryRaw<{ exists: boolean }[]>`
      SELECT to_regclass(${partition}) IS NOT NULL AS exists`;
    return row!.exists;
  }

  /** The polling clock: the real time plus what `advanceTime` added. */
  private pollingNow(): Date {
    return new Date(Date.now() + this.clockOffsetMs);
  }

  /** A provider of the app, for data that no route can create. */
  provider<T>(token: symbol): T {
    return this.app.get<T>(token, { strict: false });
  }

  get(path: string): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`);
  }

  post(path: string, body: unknown): Promise<Response> {
    return this.postText(path, JSON.stringify(body));
  }

  /** A POST with a JSON content type and the body sent as written, for bodies that are not valid JSON. */
  postText(path: string, body: string): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  }

  async track(id: string): Promise<void> {
    expect((await this.post('/api/competitors', { id })).status).toBe(201);
  }

  delete(path: string): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`, { method: 'DELETE' });
  }

  async expectHealthOk(response: Response): Promise<void> {
    expect(response.status).toBe(200);
    expect(HealthResponseSchema.parse(await response.json())).toEqual({
      status: 'ok',
    });
  }

  async expectErrorBody(response: Response, status: number, code: string): Promise<void> {
    expect(response.status).toBe(status);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['code', 'details', 'message']);
    expect(ErrorBodySchema.parse(body).code).toBe(code);
  }

  /** Two requests sent at once: one was accepted and the other refused with the error. */
  async expectOneRefused(
    responses: Response[],
    req: { accepted: number; refused: number; code: string },
  ): Promise<void> {
    expect(responses.map((response) => response.status)).toEqual(expect.arrayContaining([req.accepted, req.refused]));
    await this.expectErrorBody(
      responses.find((response) => response.status === req.refused)!,
      req.refused,
      req.code,
    );
  }
}
