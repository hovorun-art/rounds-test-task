import {
  type AddCompetitorRequest,
  AddCompetitorRequestSchema,
  type Competitor,
  type CompetitorList,
} from '@competitor-pulse/contracts';
import { DomainError } from '@competitor-pulse/kernel';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { COMPETITOR_SERVICE, type CompetitorService } from '../../domain/competitor/competitor-service.js';

@Controller('competitors')
export class CompetitorController {
  constructor(@Inject(COMPETITOR_SERVICE) private readonly competitors: CompetitorService) {}

  @Get()
  list(): Promise<CompetitorList> {
    return this.competitors.list();
  }

  @Post()
  add(@Body() body: unknown): Promise<Competitor> {
    return this.competitors.add(this.parse(body));
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.competitors.remove({ id });
  }

  private parse(body: unknown): AddCompetitorRequest {
    const result = AddCompetitorRequestSchema.safeParse(body);
    if (!result.success) {
      throw new DomainError({
        code: 'VALIDATION_FAILED',
        message: 'Invalid competitor',
        details: { issues: result.error.issues },
      });
    }
    return result.data;
  }
}
