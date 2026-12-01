import { DomainError } from '@competitor-pulse/kernel';
import type { z } from 'zod';
import type { ConfigLoader, LoadConfigLoaderRequest, LoadConfigLoaderResponse } from './config-loader.js';

export interface ZodConfigLoaderParams {
  env: Record<string, string | undefined>;
}

export class ZodConfigLoader implements ConfigLoader {
  constructor(private readonly p: ZodConfigLoaderParams) {}

  load<S extends z.ZodType>(req: LoadConfigLoaderRequest<S>): LoadConfigLoaderResponse<S> {
    const result = req.schema.safeParse(this.p.env);
    if (result.success) return result.data;

    const variables = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new DomainError({
      code: 'VALIDATION_FAILED',
      message: `Invalid configuration: ${variables.join(', ')}`,
      details: { variables },
    });
  }
}
