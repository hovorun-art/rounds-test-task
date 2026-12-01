import { z } from 'zod';

export const CompetitorIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((id) => !id.includes('/'), { message: 'A competitor id cannot contain "/"' });

export const AddCompetitorRequestSchema = z.object({ id: CompetitorIdSchema });

export const CompetitorSchema = z.object({ id: z.string(), createdAt: z.iso.datetime() });

export const CompetitorListSchema = z.array(CompetitorSchema);

export type AddCompetitorRequest = z.infer<typeof AddCompetitorRequestSchema>;
export type Competitor = z.infer<typeof CompetitorSchema>;
export type CompetitorList = z.infer<typeof CompetitorListSchema>;
