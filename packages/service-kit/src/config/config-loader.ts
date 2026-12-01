import type { z } from 'zod';

export interface LoadConfigLoaderRequest<S extends z.ZodType> {
  schema: S;
}

export type LoadConfigLoaderResponse<S extends z.ZodType> = z.output<S>;

export interface ConfigLoader {
  /** Throws a DomainError naming every missing or invalid variable. */
  load<S extends z.ZodType>(req: LoadConfigLoaderRequest<S>): LoadConfigLoaderResponse<S>;
}
