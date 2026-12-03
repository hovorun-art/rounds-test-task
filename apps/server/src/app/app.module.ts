import { HealthModule } from '@competitor-pulse/service-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import { BannerModule } from './banner/banner.module.js';
import { CompetitorModule } from './competitor/competitor.module.js';
import { DatabaseModule } from './database/database.module.js';
import { PollingModule, type RegisterPollingModuleRequest } from './polling/polling.module.js';
import { SERVER_CONFIG, type ServerConfig } from './server.config.js';
import { SummaryModule, type RegisterSummaryModuleRequest } from './summary/summary.module.js';
import { TimeModule } from './time/time.module.js';

export interface RegisterAppModuleRequest {
  config: ServerConfig;
  polling?: RegisterPollingModuleRequest;
  summary?: RegisterSummaryModuleRequest;
}

@Module({})
export class AppModule {
  static register(req: RegisterAppModuleRequest): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        HealthModule,
        DatabaseModule,
        TimeModule,
        CompetitorModule,
        BannerModule,
        PollingModule.register(req.polling ?? {}),
        SummaryModule.register(req.summary ?? {}),
      ],
      providers: [{ provide: SERVER_CONFIG, useValue: req.config }],
      exports: [SERVER_CONFIG],
    };
  }
}
