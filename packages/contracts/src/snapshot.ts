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

/** Who wrote a summary: the LLM (an answer or a reused one), or the server from the change kinds. */
export const SummarySourceSchema = z.enum(['LLM', 'CODE']);

export const SummaryStatusSchema = z.enum(['PENDING', 'DONE', 'UNUSABLE', 'UNAVAILABLE', 'CAP_REACHED']);

/** What code can tell about a changed field: the server writes one sentence per kind. */
export const ChangeKindSchema = z.enum([
  'PRICE_CHANGED',
  'DELISTED',
  'BACK',
  'NOW_LISTED',
  'TAGLINE_REMOVED',
  'DESCRIPTION_REMOVED',
]);

export const ListingFieldSchema = z.enum(['TITLE', 'TAGLINE', 'DESCRIPTION', 'PRICE']);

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
  /** The listing's fields, flat; null on a failed or not-listed poll. */
  title: z.string().nullable(),
  tagline: z.string().nullable(),
  /** The price as the source wrote it, e.g. `$29/mo`. */
  price: z.string().nullable(),
  description: z.string().nullable(),
  listing: ListingSchema.nullable(),
  /** The listing fields the source's answer lacked; empty when the answer was whole. */
  missing: z.array(ListingFieldSchema),
  failure: FailureReasonSchema.nullable(),
  previous: PreviousPollSchema.nullable(),
  /** Null only when no summary is available: pending, unusable, unavailable, at the cap, or an unchanged poll. */
  summary: z.string().nullable(),
  /** Null when `summary` is null. */
  summarySource: SummarySourceSchema.nullable(),
  /** Null on an unchanged poll. */
  summaryStatus: SummaryStatusSchema.nullable(),
  /** The kinds of a summary the server wrote from code; null otherwise. */
  changes: z.array(ChangeKindSchema).nullable(),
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

export const LastPollSchema = z.object({
  fetchedAt: z.iso.datetime(),
  outcome: PollOutcomeSchema,
  failure: FailureReasonSchema.nullable(),
});

/** The last listing of a competitor, when each field got its value, and how its last polls went. */
export const CurrentListingSchema = z.object({
  listing: ListingSchema.nullable(),
  listedAt: z.iso.datetime().nullable(),
  since: z.object({
    title: z.iso.datetime().nullable(),
    tagline: z.iso.datetime().nullable(),
    description: z.iso.datetime().nullable(),
    price: z.iso.datetime().nullable(),
  }),
  lastPoll: LastPollSchema.nullable(),
  /** While the competitor is not listed: the poll that delisted it and the not-listed polls since. */
  notListed: z.object({ since: z.iso.datetime(), polls: z.number().int().positive() }).nullable(),
});

export type SummarySource = z.infer<typeof SummarySourceSchema>;
export type SummaryStatus = z.infer<typeof SummaryStatusSchema>;
export type ChangeKind = z.infer<typeof ChangeKindSchema>;
export type ListingField = z.infer<typeof ListingFieldSchema>;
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
export type LastPoll = z.infer<typeof LastPollSchema>;
export type CurrentListing = z.infer<typeof CurrentListingSchema>;
