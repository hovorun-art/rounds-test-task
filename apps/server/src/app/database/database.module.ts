import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { DATABASE_TRANSACTION } from '../../domain/database/database-transaction.js';
import { PrismaDatabaseTransaction } from '../../infra/database/prisma-database-transaction.js';
import { softDelete } from '../../infra/database/soft-delete-extension.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';

const PLAIN_PRISMA_CLIENT = Symbol('PlainPrismaClient');
export const PRISMA_CLIENT = Symbol('PrismaClient');

/**
 * The one Prisma client the repositories share, with soft delete, closed when the app shuts down. Its calls go to the
 * open `DatabaseTransaction` when there is one.
 */
@Global()
@Module({
  providers: [
    {
      provide: PLAIN_PRISMA_CLIENT,
      inject: [SERVER_CONFIG],
      // The extension changes behaviour, not types, so the client keeps the PrismaClient type. JIT is off: compiling
      // a plan over the 98 day partitions of snapshots took seconds, longer than running it.
      useFactory: (config: ServerConfig) =>
        new PrismaClient({
          adapter: new PrismaPg({ connectionString: config.DATABASE_URL, options: '-c jit=off' }),
        }).$extends(softDelete) as unknown as PrismaClient,
    },
    {
      provide: DATABASE_TRANSACTION,
      inject: [PLAIN_PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaDatabaseTransaction({ prisma }),
    },
    {
      provide: PRISMA_CLIENT,
      inject: [DATABASE_TRANSACTION],
      useFactory: (transaction: PrismaDatabaseTransaction) => transaction.routedClient(),
    },
  ],
  exports: [PRISMA_CLIENT, DATABASE_TRANSACTION],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PLAIN_PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  onApplicationShutdown(): Promise<void> {
    return this.prisma.$disconnect();
  }
}
