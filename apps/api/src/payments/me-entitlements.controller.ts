import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { EntitlementsRepository, type EntitlementRow } from './entitlements.repository';
import { EntitlementDto } from './dto/payments.response.dto';

const ENTITLEMENT_STATUSES = ['active', 'consumed', 'expired'] as const;

/** A learner's non-money grants — packs/passes/seats (TD §2.7). Owner-scoped by the authenticated user. */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('me/entitlements')
@UseGuards(JwtAuthGuard)
export class MeEntitlementsController {
  constructor(private readonly entitlements: EntitlementsRepository) {}

  @ApiOperation({ summary: "List the learner's entitlements (packs/passes/seats)." })
  @ApiEnvelope(EntitlementDto, { isArray: true })
  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
  ): Promise<ApiResponse<EntitlementDto[]>> {
    const filter = (ENTITLEMENT_STATUSES as readonly string[]).includes(status ?? '')
      ? status
      : undefined;
    const rows = await this.entitlements.listByOwner(user.id, filter);
    return { data: rows.map(toEntitlementDto) };
  }
}

function toEntitlementDto(e: EntitlementRow): EntitlementDto {
  return {
    id: e.id,
    kind: e.kind,
    remainingUnits: e.remainingUnits,
    expiresAt: e.expiresAt ? e.expiresAt.toISOString() : null,
    status: e.status,
    sourcePurchaseId: e.sourcePurchaseId,
    createdAt: e.createdAt.toISOString(),
  };
}
