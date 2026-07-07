import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { Roles } from '../identity/decorators/roles.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { EARNING_STATUS } from '../payments/payments.constants';
import {
  EarningViewDto,
  EarningsSummaryDto,
  TutorPayoutViewDto,
} from './dto/tutor-payouts.response.dto';
import { PayoutEarningsRepository, type EarningRow } from './payout-earnings.repository';
import { PayoutsRepository, type PayoutRow } from './payouts.repository';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const EARNING_STATUSES = Object.values(EARNING_STATUS) as readonly string[];

/**
 * Tutor-facing earnings + payout history (TD §3.2). Owner-scoped: a tutor reads ONLY their own
 * `tutor_earnings` subledger + `payouts` (§7/§10) via the payouts context, which already carries the
 * identity RBAC guards. Read-only; the money-out machinery stays in the admin/payout-run path.
 */
@ApiTags('payouts')
@ApiBearerAuth()
@Controller('tutor/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('tutor')
export class TutorPayoutsController {
  constructor(
    private readonly earnings: PayoutEarningsRepository,
    private readonly payouts: PayoutsRepository,
  ) {}

  @ApiOperation({ summary: "List the current tutor's earnings (cursor-paginated)." })
  @ApiEnvelope(EarningViewDto, { isArray: true })
  @Get('earnings')
  async listEarnings(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<EarningViewDto[]>> {
    const limit = clampLimit(limitRaw);
    const filter = status && EARNING_STATUSES.includes(status) ? status : null;
    const page = await this.earnings.listByTutor(user.id, filter, limit, cursor ?? null);
    return {
      data: page.rows.map(toEarningView),
      meta: { pagination: { next_cursor: page.nextCursor, limit } },
    };
  }

  @ApiOperation({ summary: 'Net earnings totals by status for the current tutor.' })
  @ApiEnvelope(EarningsSummaryDto)
  @Get('earnings/summary')
  async earningsSummary(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponse<EarningsSummaryDto>> {
    return { data: await this.earnings.summaryByTutor(user.id) };
  }

  @ApiOperation({ summary: "List the current tutor's payouts (cursor-paginated)." })
  @ApiEnvelope(TutorPayoutViewDto, { isArray: true })
  @Get('payouts')
  async listPayouts(
    @CurrentUser() user: RequestUser,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<TutorPayoutViewDto[]>> {
    const limit = clampLimit(limitRaw);
    const page = await this.payouts.listByTutor(user.id, limit, cursor ?? null);
    return {
      data: page.rows.map(toPayoutView),
      meta: { pagination: { next_cursor: page.nextCursor, limit } },
    };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

function toEarningView(e: EarningRow): EarningViewDto {
  return {
    id: e.id,
    sessionId: e.sessionId,
    minutes: e.minutes,
    rateMinor: e.rateMinor,
    grossMinor: e.grossMinor,
    feeMinor: e.feeMinor,
    netMinor: e.netMinor,
    currency: e.currency,
    status: e.status,
    payoutId: e.payoutId,
    createdAt: e.createdAt.toISOString(),
  };
}

function toPayoutView(p: PayoutRow): TutorPayoutViewDto {
  return {
    id: p.id,
    amountMinor: p.amountMinor,
    currency: p.currency,
    status: p.status,
    method: p.method,
    disbursementProvider: p.disbursementProvider,
    providerRef: p.providerRef,
    processedAt: p.processedAt ? p.processedAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
  };
}
