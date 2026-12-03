import { type Clock, CLOCK } from '@competitor-pulse/kernel';
import { Module } from '@nestjs/common';
import { BANNER_REPOSITORY, type BannerRepository } from '../../domain/banner/banner-repository.js';
import { BANNER_SERVICE } from '../../domain/banner/banner-service.js';
import { COMPETITOR_REPOSITORY, type CompetitorRepository } from '../../domain/competitor/competitor-repository.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { BannerServiceImpl } from '../../infra/banner/banner-service.impl.js';
import { PrismaBannerRepository } from '../../infra/banner/prisma-banner-repository.js';
import { CompetitorRepositoryModule } from '../competitor/competitor-repository.module.js';
import { PRISMA_CLIENT } from '../database/database.module.js';
import { BannerController } from './banner.controller.js';

@Module({
  imports: [CompetitorRepositoryModule],
  controllers: [BannerController],
  providers: [
    {
      provide: BANNER_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaBannerRepository({ prisma }),
    },
    {
      provide: BANNER_SERVICE,
      inject: [BANNER_REPOSITORY, COMPETITOR_REPOSITORY, CLOCK],
      useFactory: (banners: BannerRepository, competitors: CompetitorRepository, clock: Clock) =>
        new BannerServiceImpl({ banners, competitors, clock }),
    },
  ],
  exports: [BANNER_SERVICE, BANNER_REPOSITORY],
})
export class BannerModule {}
