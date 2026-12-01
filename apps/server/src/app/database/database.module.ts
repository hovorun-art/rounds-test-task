import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { SERVER_CONFIG, type ServerConfig } from '../server.config.js';

export const PRISMA_CLIENT = Symbol('PrismaClient');

/** The one Prisma client the repositories share, closed when the app shuts down. */
@Global()
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT,
      inject: [SERVER_CONFIG],
      useFactory: (config: ServerConfig) =>
        new PrismaClient({ adapter: new PrismaPg({ connectionString: config.DATABASE_URL }) }),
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
