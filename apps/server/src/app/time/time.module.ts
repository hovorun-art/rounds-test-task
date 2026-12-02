import { CLOCK, SLEEPER } from '@competitor-pulse/kernel';
import { Global, Module } from '@nestjs/common';
import { SystemClock } from '../../infra/time/system-clock.js';
import { TimerSleeper } from '../../infra/time/timer-sleeper.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';

/** The one clock and sleeper of the server, started and sped up by the config (`CLOCK_START`, `CLOCK_SPEED`). */
@Global()
@Module({
  providers: [
    {
      provide: CLOCK,
      inject: [SERVER_CONFIG],
      useFactory: (config: ServerConfig) => new SystemClock({ start: config.CLOCK_START, speed: config.CLOCK_SPEED }),
    },
    {
      provide: SLEEPER,
      inject: [SERVER_CONFIG],
      useFactory: (config: ServerConfig) => new TimerSleeper({ speed: config.CLOCK_SPEED }),
    },
  ],
  exports: [CLOCK, SLEEPER],
})
export class TimeModule {}
