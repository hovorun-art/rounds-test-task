import { HealthModule } from '@competitor-pulse/service-kit';
import { Module } from '@nestjs/common';

@Module({ imports: [HealthModule] })
export class AppModule {}
