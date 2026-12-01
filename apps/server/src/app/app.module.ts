import { HealthModule } from '@competitor-pulse/service-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import { SERVER_CONFIG, type ServerConfig } from './server.config.js';

export interface RegisterAppModuleRequest {
  config: ServerConfig;
}

@Module({})
export class AppModule {
  static register(req: RegisterAppModuleRequest): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [HealthModule],
      providers: [{ provide: SERVER_CONFIG, useValue: req.config }],
      exports: [SERVER_CONFIG],
    };
  }
}
