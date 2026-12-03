import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  CreateListingStateRepositoryRequest,
  CreateListingStateRepositoryResponse,
  FindListingStateRepositoryRequest,
  FindListingStateRepositoryResponse,
  ListingStateRecord,
  ListingStateRepository,
  UpdateListingStateRepositoryRequest,
  UpdateListingStateRepositoryResponse,
} from '../../domain/snapshot/listing-state-repository.js';

export interface PrismaListingStateRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter. */
  prisma: PrismaClient;
}

/** The raw source answer is only kept to reprocess history later; no read uses it. */
const RAW = { raw: true } as const;

type ListingStateRow = Prisma.ListingStateGetPayload<{ omit: typeof RAW }>;

export class PrismaListingStateRepository implements ListingStateRepository {
  constructor(private readonly d: PrismaListingStateRepositoryDeps) {}

  async create(req: CreateListingStateRepositoryRequest): Promise<CreateListingStateRepositoryResponse> {
    const { title, tagline, description, price } = req.listing;
    try {
      const row = await this.d.prisma.listingState.create({
        data: {
          competitorId: req.competitorId,
          hash: req.hash,
          title,
          tagline,
          description,
          priceText: price.text,
          priceAmount: price.amount,
          priceCurrency: price.currency,
          pricePeriod: price.period,
          raw: req.raw as Prisma.InputJsonObject,
        },
        omit: RAW,
      });
      return this.toRecord(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  async find(req: FindListingStateRepositoryRequest): Promise<FindListingStateRepositoryResponse> {
    const rows = await this.d.prisma.listingState.findMany({ where: req.where, omit: RAW });
    return rows.map((row) => this.toRecord(row));
  }

  /** One statement, so a state marked here is one the cleanup's recheck of used_at keeps. */
  async update(req: UpdateListingStateRepositoryRequest): Promise<UpdateListingStateRepositoryResponse> {
    const [row] = await this.d.prisma.listingState.updateManyAndReturn({ where: req.where, data: req.data, omit: RAW });
    return row ? this.toRecord(row) : null;
  }

  private toRecord(row: ListingStateRow): ListingStateRecord {
    return {
      id: row.id,
      competitorId: row.competitorId,
      hash: row.hash,
      listing: {
        title: row.title,
        tagline: row.tagline,
        description: row.description,
        price: {
          text: row.priceText,
          amount: row.priceAmount === null ? null : row.priceAmount.toNumber(),
          currency: row.priceCurrency,
          period: row.pricePeriod,
        },
      },
    };
  }
}
