import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { Roles } from '../identity/decorators/roles.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { ReportViewDto } from './dto/report.view.dto';
import { ResolveReportDto } from './dto/resolve-report.dto';
import { ReportsService, type ReportView } from './reports.service';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Back-office moderation queue (TD §3.2). RBAC: staff only — same service, elevated scope (§7/§11.5). */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/moderation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminModerationController {
  constructor(private readonly reports: ReportsService) {}

  @ApiOperation({ summary: 'List reports in the moderation queue for staff.' })
  @ApiEnvelope(ReportViewDto, { isArray: true })
  @Get('reports')
  async list(
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<ReportView[]>> {
    const limit = clampLimit(limitRaw);
    const result = await this.reports.listForStaff(status ?? null, limit, cursor ?? null);
    return {
      data: result.reports,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }

  @ApiOperation({ summary: 'Resolve a moderation report.' })
  @ApiEnvelope(ReportViewDto)
  @Post('reports/:id/resolve')
  @HttpCode(HttpStatus.OK)
  async resolve(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ResolveReportDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<ReportView>> {
    return { data: await this.reports.resolve(user.id, id, dto, ip) };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
