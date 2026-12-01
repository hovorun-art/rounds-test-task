import type { DynamicModule, INestApplication, Type } from '@nestjs/common';
import type { Logger } from '../logging/logger.js';

export interface CreateServiceBootstrapRequest {
  module: Type<unknown> | DynamicModule;
  logger: Logger;
}

export type CreateServiceBootstrapResponse = INestApplication;

export interface ServiceBootstrap {
  /** Builds the app with the shared setup (security headers, /api prefix, error filter); the caller listens. */
  create(req: CreateServiceBootstrapRequest): Promise<CreateServiceBootstrapResponse>;
}
