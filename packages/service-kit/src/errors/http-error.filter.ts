import { DomainError, type ErrorCode } from '@competitor-pulse/kernel';
import type { ErrorBody } from '@competitor-pulse/contracts';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import type { Logger } from '../logging/logger.js';

const HTTP_STATUS: Record<ErrorCode, number> = {
  NOT_FOUND: 404,
  VALIDATION_FAILED: 400,
  CONFLICT: 409,
  INTERNAL: 500,
};

@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const body = this.toBody(error);
    host.switchToHttp().getResponse<Response>().status(HTTP_STATUS[body.code]).json(body);
  }

  private toBody(error: unknown): ErrorBody {
    if (error instanceof DomainError) {
      return { code: error.code, message: error.message, details: error.details };
    }
    if (error instanceof HttpException && error.getStatus() === 404) {
      return { code: 'NOT_FOUND', message: error.message, details: {} };
    }
    // Any other client error Nest raises itself (a malformed JSON body, for one) is the client's, not ours.
    if (error instanceof HttpException && error.getStatus() < 500) {
      return { code: 'VALIDATION_FAILED', message: error.message, details: {} };
    }
    this.logger.error({ message: 'Unhandled error', details: { error: String(error) } });
    return { code: 'INTERNAL', message: 'Internal server error', details: {} };
  }
}
