import { type DynamicModule, Module } from '@nestjs/common';
import { LOGGER } from '../logging/logger.js';
import type { CreateServiceBootstrapRequest } from './service-bootstrap.js';

/** The root of every service: the service's module plus the app's logger, which any module can inject by `LOGGER`. */
@Module({})
export class ServiceRootModule {
  static register(req: CreateServiceBootstrapRequest): DynamicModule {
    return {
      module: ServiceRootModule,
      global: true,
      imports: [req.module],
      providers: [{ provide: LOGGER, useValue: req.logger }],
      exports: [LOGGER],
    };
  }
}
