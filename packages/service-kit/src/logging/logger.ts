export interface LogLoggerRequest {
  message: string;
  details?: Record<string, unknown>;
}

export type LogLoggerResponse = void;

export interface Logger {
  info(req: LogLoggerRequest): LogLoggerResponse;
  error(req: LogLoggerRequest): LogLoggerResponse;
}

export const LOGGER = Symbol('Logger');
