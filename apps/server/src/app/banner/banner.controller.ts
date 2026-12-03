import type { BannerList } from '@competitor-pulse/contracts';
import { Controller, Get, Inject, Param } from '@nestjs/common';
import { BANNER_SERVICE, type BannerService } from '../../domain/banner/banner-service.js';

@Controller('competitors/:id')
export class BannerController {
  constructor(@Inject(BANNER_SERVICE) private readonly banners: BannerService) {}

  @Get('banners')
  recent(@Param('id') id: string): Promise<BannerList> {
    return this.banners.recent({ competitorId: id });
  }
}
