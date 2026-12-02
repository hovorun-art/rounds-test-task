import { type Clock, CLOCK, RANDOM, type Random, SLEEPER, type Sleeper } from '@competitor-pulse/kernel';
import { LOGGER, type Logger } from '@competitor-pulse/service-kit';
import {
  type BeforeApplicationShutdown,
  type DynamicModule,
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { DATABASE_TRANSACTION, type DatabaseTransaction } from '../../domain/database/database-transaction.js';
import { LISTING_STATE_REPOSITORY, type ListingStateRepository } from '../../domain/snapshot/listing-state-repository.js';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { CHANGE_CLASSIFIER, type ChangeClassifier } from '../../domain/summary/change-classifier.js';
import { CHANGE_PROMPT_BUILDER, type ChangePromptBuilder } from '../../domain/summary/change-prompt-builder.js';
import {
  CHANGE_SUMMARY_REPOSITORY,
  type ChangeSummaryRepository,
} from '../../domain/summary/change-summary-repository.js';
import { LLM_CLIENT, type LlmClient } from '../../domain/summary/llm-client.js';
import { LLM_DAILY_BUDGET, type LlmDailyBudget } from '../../domain/summary/llm-daily-budget.js';
import { SUMMARIZER_LOOP, type SummarizerLoop } from '../../domain/summary/summarizer-loop.js';
import { SUMMARY_ANSWER_CHECK, type SummaryAnswerCheck } from '../../domain/summary/summary-answer-check.js';
import { SUMMARY_RETRY_POLICY, type SummaryRetryPolicy } from '../../domain/summary/summary-retry-policy.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { SpacedRateLimiter } from '../../infra/rate/spaced-rate-limiter.js';
import { SystemRandom } from '../../infra/random/system-random.js';
import { ChangePromptBuilderImpl } from '../../infra/summary/change-prompt-builder.impl.js';
import { OpenAiCompatibleLlmClient } from '../../infra/summary/openai-compatible-llm-client.js';
import { PrismaLlmDailyBudget } from '../../infra/summary/prisma-llm-daily-budget.js';
import { SummarizerLoopImpl } from '../../infra/summary/summarizer-loop.impl.js';
import { SummaryAnswerCheckImpl } from '../../infra/summary/summary-answer-check.impl.js';
import { SummaryRetryPolicyImpl } from '../../infra/summary/summary-retry-policy.impl.js';
import { SystemClock } from '../../infra/time/system-clock.js';
import { TimerSleeper } from '../../infra/time/timer-sleeper.js';
import { PRISMA_CLIENT } from '../database/database.module.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';
import { SnapshotModule } from '../snapshot/snapshot.module.js';
import { ChangeSummaryRepositoryModule } from './change-summary-repository.module.js';

export interface RegisterSummaryModuleRequest {
  /** Replaces the HTTP client of the configured LLM endpoint (tests). */
  llmClient?: LlmClient;
  /** Replaces the system clock (tests). */
  clock?: Clock;
  /** Default true; false leaves the loop stopped so a test drives it with `tick`. */
  autoStart?: boolean;
}

const SUMMARY_AUTO_START = Symbol('SummaryAutoStart');

/** Starts the summarizer with the app and stops it before the database closes. */
@Injectable()
export class SummarizerLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  constructor(
    @Inject(SUMMARIZER_LOOP) private readonly loop: SummarizerLoop,
    @Inject(SUMMARY_AUTO_START) private readonly autoStart: boolean,
  ) {}

  onApplicationBootstrap(): void {
    if (this.autoStart) {
      this.loop.start();
    }
  }

  beforeApplicationShutdown(): Promise<void> {
    return this.loop.stop();
  }
}

@Module({})
export class SummaryModule {
  static register(req: RegisterSummaryModuleRequest): DynamicModule {
    return {
      module: SummaryModule,
      imports: [ChangeSummaryRepositoryModule, SnapshotModule],
      providers: [
        { provide: SUMMARY_AUTO_START, useValue: req.autoStart ?? true },
        { provide: CLOCK, useValue: req.clock ?? new SystemClock() },
        { provide: SLEEPER, useValue: new TimerSleeper() },
        { provide: RANDOM, useValue: new SystemRandom() },
        {
          provide: LLM_CLIENT,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig) =>
            req.llmClient ??
            new OpenAiCompatibleLlmClient({
              baseUrl: config.LLM_BASE_URL,
              apiKey: config.LLM_API_KEY,
              model: config.LLM_MODEL,
              timeoutSeconds: config.LLM_TIMEOUT_SECONDS,
            }),
        },
        {
          provide: CHANGE_PROMPT_BUILDER,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig) =>
            new ChangePromptBuilderImpl({
              askedLength: config.LLM_ASKED_LENGTH,
              fieldMaxLength: config.LLM_FIELD_MAX_LENGTH,
            }),
        },
        {
          provide: SUMMARY_ANSWER_CHECK,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig) => new SummaryAnswerCheckImpl({ maxLength: config.LLM_ANSWER_MAX_LENGTH }),
        },
        {
          provide: LLM_DAILY_BUDGET,
          inject: [PRISMA_CLIENT, SERVER_CONFIG],
          useFactory: (prisma: PrismaClient, config: ServerConfig) =>
            new PrismaLlmDailyBudget({ prisma }, { cap: config.LLM_DAILY_CAP }),
        },
        {
          provide: SUMMARY_RETRY_POLICY,
          inject: [RANDOM, SERVER_CONFIG],
          useFactory: (random: Random, config: ServerConfig) =>
            new SummaryRetryPolicyImpl(
              { random },
              {
                maxAttempts: config.LLM_MAX_ATTEMPTS,
                backoffSeconds: config.LLM_BACKOFF_SECONDS,
                backoffMaxSeconds: config.LLM_BACKOFF_MAX_SECONDS,
                capMaxAgeHours: config.LLM_CAP_MAX_AGE_HOURS,
              },
            ),
        },
        {
          provide: SUMMARIZER_LOOP,
          inject: [
            CHANGE_SUMMARY_REPOSITORY,
            SNAPSHOT_REPOSITORY,
            LISTING_STATE_REPOSITORY,
            CHANGE_CLASSIFIER,
            CHANGE_PROMPT_BUILDER,
            LLM_CLIENT,
            LLM_DAILY_BUDGET,
            SUMMARY_ANSWER_CHECK,
            SUMMARY_RETRY_POLICY,
            DATABASE_TRANSACTION,
            CLOCK,
            SLEEPER,
            LOGGER,
            SERVER_CONFIG,
          ],
          useFactory: (
            summaries: ChangeSummaryRepository,
            snapshots: SnapshotRepository,
            states: ListingStateRepository,
            classifier: ChangeClassifier,
            promptBuilder: ChangePromptBuilder,
            llm: LlmClient,
            budget: LlmDailyBudget,
            answerCheck: SummaryAnswerCheck,
            retryPolicy: SummaryRetryPolicy,
            transaction: DatabaseTransaction,
            clock: Clock,
            sleeper: Sleeper,
            logger: Logger,
            config: ServerConfig,
          ) =>
            new SummarizerLoopImpl(
              {
                summaries,
                snapshots,
                states,
                classifier,
                promptBuilder,
                llm,
                budget,
                answerCheck,
                retryPolicy,
                transaction,
                limiter: new SpacedRateLimiter(
                  { clock, sleeper },
                  { requestsPerSecond: config.LLM_CALLS_PER_MINUTE / 60 },
                ),
                clock,
                sleeper,
                logger,
              },
              {
                concurrency: config.LLM_CONCURRENCY,
                tickSeconds: config.LLM_TICK_SECONDS,
                leaseSeconds: config.LLM_LEASE_SECONDS,
                maxAttempts: config.LLM_MAX_ATTEMPTS,
                capMaxAgeHours: config.LLM_CAP_MAX_AGE_HOURS,
                rateLimitStreak: config.LLM_RATE_LIMIT_STREAK,
                rateLimitPauseSeconds: config.LLM_RATE_LIMIT_PAUSE_SECONDS,
              },
            ),
        },
        SummarizerLifecycle,
      ],
      exports: [SUMMARIZER_LOOP],
    };
  }
}
