import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  DatabaseTransaction,
  RunDatabaseTransactionRequest,
  RunDatabaseTransactionResponse,
} from '../../domain/database/database-transaction.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

export interface PrismaDatabaseTransactionDeps {
  /** The client with the soft-delete extension. */
  prisma: PrismaClient;
}

/** Runs `work` in an interactive Prisma transaction and routes the repositories' calls into it. */
export class PrismaDatabaseTransaction implements DatabaseTransaction {
  private readonly open = new AsyncLocalStorage<PrismaClient>();

  constructor(private readonly d: PrismaDatabaseTransactionDeps) {}

  run<T>(req: RunDatabaseTransactionRequest<T>): Promise<RunDatabaseTransactionResponse<T>> {
    return this.d.prisma.$transaction((transaction) =>
      this.open.run(transaction as unknown as PrismaClient, () => req.work()),
    );
  }

  /** The client the repositories share: every call goes to the open transaction, or to the plain client outside one. */
  routedClient(): PrismaClient {
    return new Proxy(this.d.prisma, {
      get: (prisma, property) => {
        const client = this.open.getStore() ?? prisma;
        const member: unknown = Reflect.get(client, property, client);
        return typeof member === 'function' ? member.bind(client) : member;
      },
    });
  }
}
