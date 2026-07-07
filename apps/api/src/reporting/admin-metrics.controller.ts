import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { Roles } from '../identity/decorators/roles.decorator';
import { RolesGuard } from '../identity/guards/roles.guard';
import { MetricsDto } from './dto/reporting.response.dto';
import { ReportingService, type MetricsView } from './reporting.service';

/** Back-office KPI summary (TD §3.2). RBAC: staff only — read-only aggregation (§6/§9). */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminMetricsController {
  constructor(private readonly reporting: ReportingService) {}

  @Get('metrics')
  @ApiOperation({ summary: 'Back-office KPI summary over a date window.' })
  @ApiEnvelope(MetricsDto)
  async metrics(
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<ApiResponse<MetricsView>> {
    return { data: await this.reporting.metrics(from, to) };
  }
}
