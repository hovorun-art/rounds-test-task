import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { HttpErrorFilter } from '../errors/http-error.filter.js';
import type {
  CreateServiceBootstrapRequest,
  CreateServiceBootstrapResponse,
  ServiceBootstrap,
} from './service-bootstrap.js';

export class NestServiceBootstrap implements ServiceBootstrap {
  async create(req: CreateServiceBootstrapRequest): Promise<CreateServiceBootstrapResponse> {
    const app = await NestFactory.create(req.module, { logger: false });
    app.use(helmet());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpErrorFilter(req.logger));
    return app;
  }
}
