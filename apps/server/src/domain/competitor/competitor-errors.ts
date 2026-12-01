import { DomainError } from '@competitor-pulse/kernel';

export interface CompetitorErrorParams {
  id: string;
}

export class CompetitorAlreadyTrackedError extends DomainError {
  constructor(p: CompetitorErrorParams) {
    super({ code: 'CONFLICT', message: 'The competitor is already tracked', details: { id: p.id } });
  }
}

export class CompetitorNotTrackedError extends DomainError {
  constructor(p: CompetitorErrorParams) {
    super({ code: 'NOT_FOUND', message: 'The competitor is not tracked', details: { id: p.id } });
  }
}
