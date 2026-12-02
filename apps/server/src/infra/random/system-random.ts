import { randomUUID } from 'node:crypto';
import type { NextRandomResponse, Random, UuidRandomResponse } from '@competitor-pulse/kernel';

export class SystemRandom implements Random {
  next(): NextRandomResponse {
    return Math.random();
  }

  uuid(): UuidRandomResponse {
    return randomUUID();
  }
}
