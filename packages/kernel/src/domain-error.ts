import type { ErrorCode } from './error-codes.js';

export interface DomainErrorParams {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;

  constructor(p: DomainErrorParams) {
    super(p.message);
    this.name = new.target.name;
    this.code = p.code;
    this.details = p.details ?? {};
  }
}
