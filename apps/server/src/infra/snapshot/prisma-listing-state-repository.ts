import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  AddListingStateRepositoryRequest,
  AddListingStateRepositoryResponse,
  FindByIdsListingStateRepositoryRequest,
  FindByIdsListingStateRepositoryResponse,
  FindListingStateRepositoryRequest,
  FindListingStateRepositoryResponse,
  ListingStateRecord,
  ListingStateRepository,
} from '../../domain/snapshot/listing-state-repository.js';

export interface PrismaListingStateRepositoryDeps {
  /** The client with the soft-delete extension: it supplies the "not deleted" filter. */
  prisma: PrismaClient;
}

type ListingStateRow = Prisma.ListingStateGetPayload<object>;

export class PrismaListingStateRepository implements ListingStateRepository {
  constructor(private readonly d: PrismaListingStateRepositoryDeps) {}

  async find(req: FindListingStateRepositoryRequest): Promise<FindListingStateRepositoryResponse> {
    const row = await this.d.prisma.listingState.findUnique({
      where: { competitorId_hash: { competitorId: req.competitorId, hash: req.hash } },
    });
    return row && this.toRecord(row);
  }

  async add(req: AddListingStateRepositoryRequest): Promise<AddListingStateRepositoryResponse> {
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
      });
      return this.toRecord(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return (await this.find({ competitorId: req.competitorId, hash: req.hash }))!;
      }
      throw error;
    }
  }

  async findByIds(req: FindByIdsListingStateRepositoryRequest): Promise<FindByIdsListingStateRepositoryResponse> {
    const rows = await this.d.prisma.listingState.findMany({ where: { id: { in: req.ids } } });
    return rows.map((row) => this.toRecord(row));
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
