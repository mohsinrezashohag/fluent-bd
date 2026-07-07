import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { Roles } from '../identity/decorators/roles.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import { AuditLogQueryService, type AuditLogView } from '../platform/audit-log-query.service';
import { AuditLogViewDto } from './dto/audit-log.view.dto';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * Read-only audit-log view for the back-office (TD §3.2). Hosted in the reporting context (which already
 * carries the staff RBAC guards) and reads the platform's append-only trail through its exported
 * AuditLogQueryService — never touching `audit_logs` directly (§7). RBAC: staff only.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/audit-logs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminAuditLogsController {
  constructor(private readonly auditLogs: AuditLogQueryService) {}

  @ApiOperation({ summary: 'List audit-log entries for staff, cursor-paginated.' })
  @ApiEnvelope(AuditLogViewDto, { isArray: true })
  @Get()
  async list(
    @Query('actor') actor?: string,
    @Query('targetType') targetType?: string,
    @Query('targetId') targetId?: string,
    @Query('action') action?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<AuditLogView[]>> {
    const limit = clampLimit(limitRaw);
    const result = await this.auditLogs.list(
      {
        actorUserId: actor ?? null,
        targetType: targetType ?? null,
        targetId: targetId ?? null,
        action: action ?? null,
      },
      limit,
      cursor ?? null,
    );
    return {
      data: result.entries,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
