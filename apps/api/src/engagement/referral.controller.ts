import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { RedeemReferralDto } from './dto/redeem-referral.dto';
import { ReferralsService, type ReferralView } from './referrals.service';

/** Referral code + redemption (TD §3.2). Owner-scoped by the authenticated user (CLAUDE.md §9). */
@ApiTags('engagement')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReferralController {
  constructor(private readonly referrals: ReferralsService) {}

  /** The caller's own share code + reward status (created on first read). */
  @ApiOperation({ summary: "Get the current user's referral code and status." })
  @ApiEnvelope()
  @Get('me/referral')
  async myReferral(@CurrentUser() user: RequestUser): Promise<ApiResponse<ReferralView>> {
    return { data: await this.referrals.getMyReferral(user.id) };
  }

  /** Redeem another user's code as the referee. Links only — the bonus grants on the first lesson. */
  @ApiOperation({ summary: "Redeem another user's referral code." })
  @ApiEnvelope(undefined, { created: true })
  @Post('referrals/redeem')
  async redeem(
    @CurrentUser() user: RequestUser,
    @Body() dto: RedeemReferralDto,
  ): Promise<ApiResponse<ReferralView>> {
    return { data: await this.referrals.redeem(user.id, dto.code) };
  }
}
