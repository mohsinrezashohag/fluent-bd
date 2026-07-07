import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { CreateReportDto } from './dto/create-report.dto';
import { ReportsService, type ReportView } from './reports.service';

/** Flagging surface (TD §2.6/§3.2). Any authenticated user may file a report (CLAUDE.md §9). */
@ApiTags('moderation')
@ApiBearerAuth()
@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @ApiOperation({ summary: 'File a report against a user, session, or review.' })
  @ApiEnvelope(undefined, { created: true })
  @Post()
  async create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateReportDto,
  ): Promise<ApiResponse<ReportView>> {
    return { data: await this.reports.create(user.id, dto) };
  }
}
