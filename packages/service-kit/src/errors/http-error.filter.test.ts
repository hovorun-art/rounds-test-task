import { DomainError } from '@competitor-pulse/kernel';
import {
  type ArgumentsHost,
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { describe, expect, it } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { Logger } from '../logging/logger.js';
import { HttpErrorFilter } from './http-error.filter.js';

/** Runs the filter on one error and returns what it answered and what it logged. */
function answerTo(error: unknown) {
  const logger = mockDeep<Logger>();
  const response = mockDeep<Response>();
  response.status.mockReturnValueOnce(response);
  const host = mockDeep<ArgumentsHost>();
  host.switchToHttp.mockReturnValueOnce({ getResponse: () => response } as never);

  new HttpErrorFilter(logger).catch(error, host);

  return { status: response.status.mock.calls[0]?.[0], body: response.json.mock.calls[0]?.[0], logger };
}

describe('HttpErrorFilter', () => {
  it.each([
    ['NOT_FOUND', 404],
    ['VALIDATION_FAILED', 400],
    ['CONFLICT', 409],
    ['INTERNAL', 500],
  ] as const)('answers a DomainError %s with status %i and its body', (code, status) => {
    const answer = answerTo(new DomainError({ code, message: 'Refused', details: { id: 'acme' } }));

    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({ code, message: 'Refused', details: { id: 'acme' } });
  });

  it('answers a Nest 404 with NOT_FOUND', () => {
    const answer = answerTo(new NotFoundException('Cannot GET /api/x'));

    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ code: 'NOT_FOUND', message: 'Cannot GET /api/x', details: {} });
  });

  it('answers another Nest client error with VALIDATION_FAILED', () => {
    const answer = answerTo(new BadRequestException('Unexpected token in JSON'));

    expect(answer.status).toBe(400);
    expect(answer.body).toEqual({ code: 'VALIDATION_FAILED', message: 'Unexpected token in JSON', details: {} });
  });

  it('answers an unknown error with INTERNAL and keeps its text out of the body', () => {
    const answer = answerTo(new Error('password=secret'));

    expect(answer.status).toBe(500);
    expect(answer.body).toEqual({ code: 'INTERNAL', message: 'Internal server error', details: {} });
  });

  it('answers a Nest server error with INTERNAL', () => {
    const answer = answerTo(new InternalServerErrorException('pool exhausted'));

    expect(answer.status).toBe(500);
    expect(answer.body).toEqual({ code: 'INTERNAL', message: 'Internal server error', details: {} });
  });

  it('logs a Nest server error', () => {
    const answer = answerTo(new InternalServerErrorException('pool exhausted'));

    expect(answer.logger.error).toHaveBeenCalledOnce();
  });

  it('logs an unknown error', () => {
    const answer = answerTo(new Error('password=secret'));

    expect(answer.logger.error).toHaveBeenCalledWith({
      message: 'Unhandled error',
      details: { error: 'Error: password=secret' },
    });
  });

  it.each([
    ['a DomainError', new DomainError({ code: 'NOT_FOUND', message: 'No such competitor' })],
    ['a Nest 404', new NotFoundException('Cannot GET /api/x')],
    ['a Nest 400', new BadRequestException('Unexpected token in JSON')],
  ])('does not log an expected error: %s', (_case, error) => {
    const answer = answerTo(error);

    expect(answer.logger.error).not.toHaveBeenCalled();
  });
});
