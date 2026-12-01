import { ERROR_CODES } from '@competitor-pulse/kernel';
import { z } from 'zod';

export const ErrorCodeSchema = z.enum(ERROR_CODES);

export const ErrorBodySchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.record(z.string(), z.unknown()),
});

export type ErrorBody = z.infer<typeof ErrorBodySchema>;
