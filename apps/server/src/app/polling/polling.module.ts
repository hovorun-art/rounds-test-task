import { type Clock, CLOCK, SLEEPER, type Sleeper } from '@competitor-pulse/kernel';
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
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import { LISTING_NORMALIZER, type ListingNormalizer } from '../../domain/listing/listing-normalizer.js';
import { LISTING_SOURCE, type ListingSource } from '../../domain/listing/listing-source.js';
import { PRICE_PARSER_FALLBACK, type PriceParserFallback } from '../../domain/listing/price-parser-fallback.js';
import { COMPETITOR_POLL, type CompetitorPoll } from '../../domain/polling/competitor-poll.js';
import { POLLING_LOOP, type PollingLoop } from '../../domain/polling/polling-loop.js';
import { POLLING_SCHEDULE } from '../../domain/polling/polling-schedule.js';
import {
  LISTING_STATE_REPOSITORY,
  type ListingStateRepository,
} from '../../domain/snapshot/listing-state-repository.js';
import { SNAPSHOT_REPOSITORY, type SnapshotRepository } from '../../domain/snapshot/snapshot-repository.js';
import { CHANGE_CLASSIFIER, type ChangeClassifier } from '../../domain/summary/change-classifier.js';
import { CHANGE_HISTORY, type ChangeHistory } from '../../domain/summary/change-history.js';
import {
  CHANGE_SUMMARY_REPOSITORY,
  type ChangeSummaryRepository,
} from '../../domain/summary/change-summary-repository.js';
import { HttpListingSource } from '../../infra/listing/http-listing-source.js';
import { ListingNormalizerImpl } from '../../infra/listing/listing-normalizer.impl.js';
import { CompetitorPollImpl } from '../../infra/polling/competitor-poll.impl.js';
import { PollingLoopImpl } from '../../infra/polling/polling-loop.impl.js';
import { NotImplementedPriceParserFallback } from '../../infra/summary/not-implemented-price-parser-fallback.js';
import { SpacedRateLimiter } from '../../infra/rate/spaced-rate-limiter.js';
import { SystemClock } from '../../infra/time/system-clock.js';
import { TimerSleeper } from '../../infra/time/timer-sleeper.js';
import { CompetitorRepositoryModule } from '../competitor/competitor-repository.module.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';
import { SnapshotModule } from '../snapshot/snapshot.module.js';
import { ChangeSummaryRepositoryModule } from '../summary/change-summary-repository.module.js';

export interface RegisterPollingModuleRequest {
  /** Replaces the HTTP listing source (tests). */
  listingSource?: ListingSource;
  /** Replaces the system clock (tests). */
  clock?: Clock;
  /** Default true; false leaves the loop stopped so a test drives it with `tick`. */
  autoStart?: boolean;
}

const POLLING_AUTO_START = Symbol('PollingAutoStart');

/** Starts the loop with the app and stops it before the database closes. */
@Injectable()
export class PollingLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  constructor(
    @Inject(POLLING_LOOP) private readonly loop: PollingLoop,
    @Inject(POLLING_AUTO_START) private readonly autoStart: boolean,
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
export class PollingModule {
  static register(req: RegisterPollingModuleRequest): DynamicModule {
    return {
      module: PollingModule,
      /** The competitor service, in another module, tells the schedule of an add or remove. */
      global: true,
      imports: [CompetitorRepositoryModule, SnapshotModule, ChangeSummaryRepositoryModule],
      providers: [
        { provide: POLLING_AUTO_START, useValue: req.autoStart ?? true },
        {
          provide: CLOCK,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig) =>
            req.clock ?? new SystemClock({ start: config.CLOCK_START, speed: config.CLOCK_SPEED }),
        },
        {
          provide: SLEEPER,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig) => new TimerSleeper({ speed: config.CLOCK_SPEED }),
        },
        {
          provide: PRICE_PARSER_FALLBACK,
          useFactory: () => new NotImplementedPriceParserFallback(),
        },
        {
          provide: LISTING_NORMALIZER,
          inject: [PRICE_PARSER_FALLBACK],
          useFactory: (priceParserFallback: PriceParserFallback) => new ListingNormalizerImpl({ priceParserFallback }),
        },
        {
          provide: LISTING_SOURCE,
          inject: [SERVER_CONFIG],
          useFactory: (config: ServerConfig) =>
            req.listingSource ??
            new HttpListingSource({
              baseUrl: config.LISTING_SOURCE_BASE_URL,
              requestTimeoutSeconds: config.SOURCE_REQUEST_TIMEOUT_SECONDS,
            }),
        },
        {
          provide: COMPETITOR_POLL,
          inject: [
            SNAPSHOT_REPOSITORY,
            LISTING_STATE_REPOSITORY,
            CHANGE_SUMMARY_REPOSITORY,
            CHANGE_CLASSIFIER,
            CHANGE_HISTORY,
            DATABASE_TRANSACTION,
            LISTING_SOURCE,
            LISTING_NORMALIZER,
            CLOCK,
            LOGGER,
            SERVER_CONFIG,
          ],
          useFactory: (
            snapshots: SnapshotRepository,
            states: ListingStateRepository,
            summaries: ChangeSummaryRepository,
            classifier: ChangeClassifier,
            history: ChangeHistory,
            transaction: DatabaseTransaction,
            source: ListingSource,
            normalizer: ListingNormalizer,
            clock: Clock,
            logger: Logger,
            config: ServerConfig,
          ) =>
            new CompetitorPollImpl(
              {
                snapshots,
                states,
                summaries,
                classifier,
                history,
                transaction,
                source,
                normalizer,
                clock,
                logger,
              },
              {
                requestTimeoutSeconds: config.SOURCE_REQUEST_TIMEOUT_SECONDS,
                deadlineSeconds: config.POLL_DEADLINE_SECONDS,
                retentionDays: config.HISTORY_RETENTION_DAYS,
              },
            ),
        },
        {
          provide: POLLING_LOOP,
          inject: [COMPETITOR_REPOSITORY, SNAPSHOT_REPOSITORY, COMPETITOR_POLL, CLOCK, SLEEPER, LOGGER, SERVER_CONFIG],
          useFactory: (
            competitors: CompetitorRepository,
            snapshots: SnapshotRepository,
            poll: CompetitorPoll,
            clock: Clock,
            sleeper: Sleeper,
            logger: Logger,
            config: ServerConfig,
          ) => {
            const requestsPerSecond = config.SOURCE_REQUESTS_PER_SECOND / config.POLL_INSTANCE_COUNT;
            return new PollingLoopImpl(
              {
                competitors,
                snapshots,
                poll,
                limiter: new SpacedRateLimiter({ clock, sleeper }, { requestsPerSecond }),
                clock,
                sleeper,
                logger,
              },
              {
                intervalSeconds: config.POLL_INTERVAL_SECONDS,
                deadlineSeconds: config.POLL_DEADLINE_SECONDS,
                stuckMarginSeconds: config.POLL_STUCK_MARGIN_SECONDS,
                instanceIndex: config.POLL_INSTANCE_INDEX,
                instanceCount: config.POLL_INSTANCE_COUNT,
                maxInFlight: config.POLL_MAX_IN_FLIGHT,
                refreshSeconds: config.POLL_REFRESH_SECONDS,
                reportSeconds: config.POLL_REPORT_SECONDS,
                requestsPerSecond,
              },
            );
          },
        },
        { provide: POLLING_SCHEDULE, useExisting: POLLING_LOOP },
        PollingLifecycle,
      ],
      exports: [POLLING_LOOP, POLLING_SCHEDULE],
    };
  }
}
