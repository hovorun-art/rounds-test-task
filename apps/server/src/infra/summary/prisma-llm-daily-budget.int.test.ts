import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MigratedDatabase } from '../../../test/migrated-database.js';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../database/soft-delete-extension.js';
import { PrismaLlmDailyBudget } from './prisma-llm-daily-budget.js';

const NOW = new Date('2026-12-02T10:00:00Z');
const DAY = new Date('2026-12-02T00:00:00Z');

describe('PrismaLlmDailyBudget', () => {
  let database: MigratedDatabase;
  let raw: PrismaClient;
  let prisma: PrismaClient;

  const budgetWithCap = (cap: number) => new PrismaLlmDailyBudget({ prisma }, { cap });
  const callsOf = async (day: Date) => (await raw.llmUsage.findUnique({ where: { day } }))?.calls;

  beforeAll(async () => {
    database = await MigratedDatabase.start();
    raw = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
    prisma = raw.$extends(softDelete) as unknown as PrismaClient;
  });

  afterAll(async () => {
    await raw.$disconnect();
    await database.stop();
  });

  beforeEach(async () => {
    await database.empty();
  });

  it('reserves calls until the cap and then refuses', async () => {
    const budget = budgetWithCap(2);

    const answers = [await budget.reserve({ now: NOW }), await budget.reserve({ now: NOW }), await budget.reserve({ now: NOW })];

    expect(answers.map((answer) => answer.reserved)).toEqual([true, true, false]);
    expect(await callsOf(DAY)).toBe(2);
  });

  it('counts each UTC day on its own and names the day it reserved on', async () => {
    const budget = budgetWithCap(1);
    await budget.reserve({ now: NOW });

    const nextDay = await budget.reserve({ now: new Date('2026-12-03T00:00:01Z') });

    expect(nextDay).toEqual({ reserved: true, day: new Date('2026-12-03T00:00:00Z') });
  });

  it('holds the cap with two summarizers when one call is left', async () => {
    const [first, second] = [budgetWithCap(1), budgetWithCap(1)];

    const answers = await Promise.all([first.reserve({ now: NOW }), second.reserve({ now: NOW })]);

    expect(answers.filter((answer) => answer.reserved)).toHaveLength(1);
    expect(await callsOf(DAY)).toBe(1);
  });

  it('gives a call back on the day it was reserved on', async () => {
    const budget = budgetWithCap(5);
    await budget.reserve({ now: NOW });
    await budget.reserve({ now: NOW });

    await budget.release({ day: DAY });

    expect(await callsOf(DAY)).toBe(1);
  });

  it('never gives back below 0', async () => {
    const budget = budgetWithCap(5);
    await budget.reserve({ now: NOW });

    await budget.release({ day: DAY });
    await budget.release({ day: DAY });

    expect(await callsOf(DAY)).toBe(0);
  });
});
