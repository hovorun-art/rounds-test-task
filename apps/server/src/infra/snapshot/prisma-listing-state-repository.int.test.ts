import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MigratedDatabase } from "../../../test/migrated-database.js";
import { PrismaClient } from "../../generated/prisma/client.js";
import { softDelete } from "../database/soft-delete-extension.js";
import { PrismaListingStateRepository } from "./prisma-listing-state-repository.js";

const LISTING = {
  title: "Acme CRM",
  tagline: null,
  description: "Track leads",
  price: {
    text: "$39/mo",
    amount: 39,
    currency: "USD",
    period: "MONTH" as const,
  },
};

const UNREADABLE_PRICE_LISTING = {
  title: "Acme CRM",
  tagline: null,
  description: null,
  price: { text: "Contact sales", amount: null, currency: null, period: null },
};

const DECIMAL_PRICE_LISTING = {
  title: "Acme CRM",
  tagline: "Simple CRM",
  description: "Track leads",
  price: {
    text: "$39.5/yr",
    amount: 39.5,
    currency: "USD",
    period: "YEAR" as const,
  },
};

describe("PrismaListingStateRepository", () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let repository: PrismaListingStateRepository;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database.url }),
    });
    repository = new PrismaListingStateRepository({
      prisma: raw.$extends(softDelete) as unknown as PrismaClient,
    });
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
    await raw.competitor.createMany({
      data: [{ id: "acme-crm" }, { id: "orbit-hr" }],
    });
  });

  it("creates a state and answers it with its listing", async () => {
    const created = await repository.create({
      competitorId: "acme-crm",
      hash: "h1",
      listing: LISTING,
      raw: { title: "Acme CRM" },
    });

    expect(created).toEqual({
      id: expect.any(Number),
      competitorId: "acme-crm",
      hash: "h1",
      listing: LISTING,
    });
  });

  it("stores the raw payload", async () => {
    await repository.create({
      competitorId: "acme-crm",
      hash: "h1",
      listing: LISTING,
      raw: { title: "Acme CRM" },
    });

    const row = await raw.listingState.findFirstOrThrow({
      where: { competitorId: "acme-crm", hash: "h1" },
    });

    expect(row.raw).toEqual({ title: "Acme CRM" });
  });

  it.each([
    { shape: "an unreadable price", listing: UNREADABLE_PRICE_LISTING },
    { shape: "a decimal amount and a tagline", listing: DECIMAL_PRICE_LISTING },
  ])(
    "gives back a listing with $shape as it was created",
    async ({ listing }) => {
      const created = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing,
        raw: {},
      });

      const found = await repository.find({
        where: { competitorId: "acme-crm" },
      });

      expect(created?.listing).toEqual(listing);
      expect(found[0]?.listing).toEqual(listing);
    },
  );

  it("creates a state for each competitor that has the same hash", async () => {
    await repository.create({
      competitorId: "acme-crm",
      hash: "h1",
      listing: LISTING,
      raw: {},
    });

    await repository.create({
      competitorId: "orbit-hr",
      hash: "h1",
      listing: LISTING,
      raw: {},
    });

    expect(await raw.listingState.count()).toBe(2);
  });

  it("answers null and keeps the first state when the hash is created a second time", async () => {
    await repository.create({
      competitorId: "acme-crm",
      hash: "h1",
      listing: LISTING,
      raw: { n: 1 },
    });

    const second = await repository.create({
      competitorId: "acme-crm",
      hash: "h1",
      listing: LISTING,
      raw: { n: 2 },
    });

    expect(second).toBeNull();
    expect(await raw.listingState.count()).toBe(1);
  });

  it("creates one state when the same hash is created at the same time", async () => {
    const created = await Promise.all([
      repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      }),
      repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      }),
    ]);

    expect(created.filter((state) => state === null)).toHaveLength(1);
    expect(await raw.listingState.count()).toBe(1);
  });

  describe("find", () => {
    it("finds the state of the given competitor and hash", async () => {
      await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await repository.create({
        competitorId: "acme-crm",
        hash: "h2",
        listing: LISTING,
        raw: {},
      });

      const found = await repository.find({
        where: { competitorId: "acme-crm", hash: "h2" },
      });

      expect(found).toEqual([
        expect.objectContaining({ competitorId: "acme-crm", hash: "h2" }),
      ]);
    });

    it("finds the states of the given hash of every competitor", async () => {
      await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await repository.create({
        competitorId: "orbit-hr",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await repository.create({
        competitorId: "orbit-hr",
        hash: "h2",
        listing: LISTING,
        raw: {},
      });

      const found = await repository.find({ where: { hash: "h1" } });

      expect(found.map((state) => state.competitorId).sort()).toEqual([
        "acme-crm",
        "orbit-hr",
      ]);
    });

    it("finds the states of the given competitor", async () => {
      await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await repository.create({
        competitorId: "orbit-hr",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });

      const found = await repository.find({
        where: { competitorId: "orbit-hr" },
      });

      expect(found).toEqual([
        expect.objectContaining({ competitorId: "orbit-hr" }),
      ]);
    });

    it("does not find the hash of another competitor", async () => {
      await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });

      expect(
        await repository.find({
          where: { competitorId: "orbit-hr", hash: "h1" },
        }),
      ).toEqual([]);
    });

    it("finds the states of the given ids only", async () => {
      const first = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await repository.create({
        competitorId: "acme-crm",
        hash: "h2",
        listing: LISTING,
        raw: {},
      });
      const third = await repository.create({
        competitorId: "orbit-hr",
        hash: "h3",
        listing: LISTING,
        raw: {},
      });

      const found = await repository.find({
        where: { id: { in: [first!.id, third!.id] } },
      });

      expect(found).toHaveLength(2);
      expect(found).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: first!.id, hash: "h1" }),
          expect.objectContaining({ id: third!.id, hash: "h3" }),
        ]),
      );
    });

    it("finds nothing for no ids", async () => {
      await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });

      expect(await repository.find({ where: { id: { in: [] } } })).toEqual([]);
    });

    it("finds nothing for ids that do not exist", async () => {
      expect(
        await repository.find({ where: { id: { in: [987654] } } }),
      ).toEqual([]);
    });

    it("does not find a deleted state", async () => {
      const state = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await raw.listingState.update({
        where: { id: state!.id },
        data: { deletedAt: new Date() },
      });

      expect(
        await repository.find({
          where: { competitorId: "acme-crm", hash: "h1" },
        }),
      ).toEqual([]);
    });
  });

  describe("update", () => {
    const USED_AT = new Date("2026-12-02T12:00:00.000Z");

    it("marks a state used by its id and answers it", async () => {
      const state = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });

      const marked = await repository.update({
        where: { id: state!.id },
        data: { usedAt: USED_AT },
      });

      expect(marked).toEqual(state);
      expect(
        (await raw.listingState.findUniqueOrThrow({ where: { id: state!.id } }))
          .usedAt,
      ).toEqual(USED_AT);
    });

    it("marks a state used by its competitor and hash and answers it", async () => {
      const state = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });

      const marked = await repository.update({
        where: { competitorId: "acme-crm", hash: "h1" },
        data: { usedAt: USED_AT },
      });

      expect(marked).toEqual(state);
      expect(
        (await raw.listingState.findUniqueOrThrow({ where: { id: state!.id } }))
          .usedAt,
      ).toEqual(USED_AT);
    });

    it("leaves another competitor's state with the same hash as it was", async () => {
      await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      const other = await repository.create({
        competitorId: "orbit-hr",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      const { usedAt } = await raw.listingState.findUniqueOrThrow({
        where: { id: other!.id },
      });

      await repository.update({
        where: { competitorId: "acme-crm", hash: "h1" },
        data: { usedAt: USED_AT },
      });

      expect(
        (await raw.listingState.findUniqueOrThrow({ where: { id: other!.id } }))
          .usedAt,
      ).toEqual(usedAt);
    });

    it("answers null for a soft-deleted state and leaves it as it was", async () => {
      const state = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await raw.listingState.update({
        where: { id: state!.id },
        data: { deletedAt: new Date() },
      });
      const { usedAt } = await raw.listingState.findUniqueOrThrow({
        where: { id: state!.id },
      });

      const marked = await repository.update({
        where: { id: state!.id },
        data: { usedAt: USED_AT },
      });

      expect(marked).toBeNull();
      expect(
        (await raw.listingState.findUniqueOrThrow({ where: { id: state!.id } }))
          .usedAt,
      ).toEqual(usedAt);
    });

    it("answers null when no state has that hash", async () => {
      const marked = await repository.update({
        where: { competitorId: "acme-crm", hash: "h1" },
        data: { usedAt: USED_AT },
      });

      expect(marked).toBeNull();
    });

    it("answers null for a state deleted meanwhile", async () => {
      const state = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await raw.$executeRaw`DELETE FROM listing_states WHERE id = ${state!.id}`;

      const marked = await repository.update({
        where: { id: state!.id },
        data: { usedAt: USED_AT },
      });

      expect(marked).toBeNull();
    });
  });

  describe("a state used by a poll", () => {
    const deleteState = (id: number) =>
      raw.$executeRaw`DELETE FROM listing_states WHERE id = ${id}`;

    it("creates a new state for a listing whose state was deleted", async () => {
      const state = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });
      await deleteState(state!.id);

      const renewed = await repository.create({
        competitorId: "acme-crm",
        hash: "h1",
        listing: LISTING,
        raw: {},
      });

      expect(renewed).toEqual({ ...state, id: expect.any(Number) });
      expect(renewed!.id).not.toBe(state!.id);
    });
  });
});
