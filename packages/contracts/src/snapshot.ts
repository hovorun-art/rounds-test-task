import { z } from 'zod';

export const PollOutcomeSchema = z.enum(['LISTED', 'NOT_LISTED', 'FAILED']);

export const FailureReasonSchema = z.enum([
  'TIMEOUT',
  'UNREACHABLE',
  'ERROR_STATUS',
  'UNREADABLE',
  'RATE_LIMITED',
  'INTERRUPTED',
]);

export const PriceSchema = z.object({
  text: z.string().nullable(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  period: z.enum(['MONTH', 'YEAR']).nullable(),
});

export const ListingSchema = z.object({
  title: z.string().nullable(),
  tagline: z.string().nullable(),
  description: z.string().nullable(),
  price: PriceSchema,
});

/** The listed or not-listed poll before a changed poll. */
export const PreviousPollSchema = z.object({
  outcome: z.enum(['LISTED', 'NOT_LISTED']),
  listing: ListingSchema.nullable(),
});

export const SnapshotSchema = z.object({
  id: z.string(),
  fetchedAt: z.iso.datetime(),
  outcome: PollOutcomeSchema,
  changed: z.boolean(),
  listing: ListingSchema.nullable(),
  failure: FailureReasonSchema.nullable(),
  previous: PreviousPollSchema.nullable(),
});

export const SnapshotListSchema = z.array(SnapshotSchema);

export const SnapshotListQuerySchema = z.object({
  before: z.iso.datetime().optional(),
  changed: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const PricePointSchema = z.object({
  fetchedAt: z.iso.datetime(),
  price: PriceSchema.nullable(),
});

export const PricePointListSchema = z.array(PricePointSchema);

export type PollOutcome = z.infer<typeof PollOutcomeSchema>;
export type FailureReason = z.infer<typeof FailureReasonSchema>;
export type Price = z.infer<typeof PriceSchema>;
export type Listing = z.infer<typeof ListingSchema>;
export type PreviousPoll = z.infer<typeof PreviousPollSchema>;
export type Snapshot = z.infer<typeof SnapshotSchema>;
export type SnapshotList = z.infer<typeof SnapshotListSchema>;
export type SnapshotListQuery = z.infer<typeof SnapshotListQuerySchema>;
export type PricePoint = z.infer<typeof PricePointSchema>;
export type PricePointList = z.infer<typeof PricePointListSchema>;
