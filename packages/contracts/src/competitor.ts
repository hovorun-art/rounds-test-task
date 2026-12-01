import { z } from 'zod';
import { FailureReasonSchema, PollOutcomeSchema } from './snapshot.js';

export const CompetitorIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((id) => !id.includes('/'), { message: 'A competitor id cannot contain "/"' })
  .refine((id) => id !== '.' && id !== '..', { message: 'A competitor id cannot be "." or ".."' })
  // Control characters are invisible in an id, and NUL cannot be stored in PostgreSQL.
  .refine((id) => ![...id].some((character) => character < ' ' || character === '\u007F'), {
    message: 'A competitor id cannot contain control characters',
  })
  // A lone surrogate cannot be URI-encoded and is stored as U+FFFD.
  .refine((id) => !/\p{Surrogate}/u.test(id), { message: 'A competitor id cannot contain broken Unicode' });

export const AddCompetitorRequestSchema = z.object({ id: CompetitorIdSchema });

export const LastPollSchema = z.object({
  fetchedAt: z.iso.datetime(),
  outcome: PollOutcomeSchema,
  failure: FailureReasonSchema.nullable(),
});

export const CompetitorSchema = z.object({
  id: z.string(),
  createdAt: z.iso.datetime(),
  lastPoll: LastPollSchema.nullable(),
});

export const CompetitorListSchema = z.array(CompetitorSchema);

export type AddCompetitorRequest = z.infer<typeof AddCompetitorRequestSchema>;
export type LastPoll = z.infer<typeof LastPollSchema>;
export type Competitor = z.infer<typeof CompetitorSchema>;
export type CompetitorList = z.infer<typeof CompetitorListSchema>;
