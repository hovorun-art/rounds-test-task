import pino from 'pino';
import type { Logger, LogLoggerRequest, LogLoggerResponse } from './logger.js';

export interface PinoLoggerParams {
  level: string;
}

export class PinoLogger implements Logger {
  private readonly pino: pino.Logger;

  constructor(p: PinoLoggerParams) {
    this.pino = pino({ level: p.level });
  }

  info(req: LogLoggerRequest): LogLoggerResponse {
    this.pino.info(req.details ?? {}, req.message);
  }

  error(req: LogLoggerRequest): LogLoggerResponse {
    this.pino.error(req.details ?? {}, req.message);
  }
}
