import type {
  LlmDailyBudget,
  ReleaseLlmDailyBudgetRequest,
  ReleaseLlmDailyBudgetResponse,
  ReserveLlmDailyBudgetRequest,
  ReserveLlmDailyBudgetResponse,
} from '../../domain/summary/llm-daily-budget.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

export interface PrismaLlmDailyBudgetDeps {
  prisma: PrismaClient;
}

export interface PrismaLlmDailyBudgetParams {
  /** The counted calls allowed per UTC day. */
  cap: number;
}

/** The day's call count in `llm_usage`; the database decides who gets the last call under the cap. */
export class PrismaLlmDailyBudget implements LlmDailyBudget {
  constructor(
    private readonly d: PrismaLlmDailyBudgetDeps,
    private readonly p: PrismaLlmDailyBudgetParams,
  ) {}

  async reserve(req: ReserveLlmDailyBudgetRequest): Promise<ReserveLlmDailyBudgetResponse> {
    const day = this.utcDay(req.now);
    // One statement: the insert starts the day at 1, the update runs only while the day is under the cap.
    const reserved = await this.d.prisma.$queryRaw<{ calls: number }[]>`
      INSERT INTO llm_usage (day, calls, updated_at)
      VALUES (${day}::date, 1, now())
      ON CONFLICT (day) DO UPDATE SET calls = llm_usage.calls + 1, updated_at = now()
      WHERE llm_usage.calls < ${this.p.cap}
      RETURNING calls`;
    return { reserved: reserved.length > 0, day };
  }

  async release(req: ReleaseLlmDailyBudgetRequest): Promise<ReleaseLlmDailyBudgetResponse> {
    await this.d.prisma.llmUsage.updateMany({
      where: { day: req.day, calls: { gt: 0 } },
      data: { calls: { decrement: 1 } },
    });
  }

  private utcDay(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}
