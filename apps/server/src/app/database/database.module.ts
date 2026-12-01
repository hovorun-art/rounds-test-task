import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { softDelete } from '../../infra/database/soft-delete-extension.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';

export const PRISMA_CLIENT = Symbol('PrismaClient');

/** The one Prisma client the repositories share, with soft delete, closed when the app shuts down. */
@Global()
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT,
      inject: [SERVER_CONFIG],
      // The extension changes behaviour, not types, so the client keeps the PrismaClient type.
      useFactory: (config: ServerConfig) =>
        new PrismaClient({ adapter: new PrismaPg({ connectionString: config.DATABASE_URL }) }).$extends(
          softDelete,
        ) as unknown as PrismaClient,
    },
  ],
  exports: [PRISMA_CLIENT],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  onApplicationShutdown(): Promise<void> {
    return this.prisma.$disconnect();
  }
}
