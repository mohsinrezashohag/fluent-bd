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
import { CurrentUser } from './decorators/current-user.decorator';
import { Roles } from './decorators/roles.decorator';
import { DecideVerificationDto } from './dto/decide-verification.dto';
import { DecisionViewDto, VerificationViewDto } from './dto/verification.view.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { TutorVerificationService } from './tutor-verification.service';
import type { TutorVerificationRow } from './tutor-verifications.repository';
import type { RequestUser } from './types';

interface VerificationView {
  id: string;
  tutorUserId: string;
  kind: string;
  evidenceUrl: string | null;
  decision: string;
  decidedAt: string | null;
  reviewerUserId: string | null;
  notes: string | null;
}

interface DecisionView {
  verification: VerificationView;
  tutor: {
    userId: string;
    status: string;
    verifiedBand: string | null;
    kidsApproved: boolean;
  } | null;
}

/** Staff review of tutor verifications (TD §3.2). RBAC: staff only (CLAUDE.md §10). Decisions flip the
 *  tutor to verified and are audit-logged inside the service. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminTutorVerificationsController {
  constructor(private readonly verifications: TutorVerificationService) {}

  @ApiOperation({ summary: 'List tutor verifications by decision status.' })
  @ApiEnvelope(VerificationViewDto, { isArray: true })
  @Get('tutor-verifications')
  async list(@Query('decision') decision?: string): Promise<ApiResponse<VerificationView[]>> {
    const filter =
      decision === 'approved' || decision === 'rejected' || decision === 'pending'
        ? decision
        : 'pending';
    const rows = await this.verifications.list(filter);
    return { data: rows.map(toVerificationView) };
  }

  @ApiOperation({ summary: 'Record a staff decision on a tutor verification.' })
  @ApiEnvelope(DecisionViewDto)
  @Post('tutor-verifications/:id/decision')
  @HttpCode(HttpStatus.OK)
  async decide(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DecideVerificationDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<DecisionView>> {
    const result = await this.verifications.decide(user.id, id, dto, ip);
    return {
      data: {
        verification: toVerificationView(result.verification),
        tutor: result.profile
          ? {
              userId: result.profile.userId,
              status: result.profile.status,
              verifiedBand: result.profile.verifiedBand,
              kidsApproved: result.profile.kidsApproved,
            }
          : null,
      },
    };
  }
}

function toVerificationView(row: TutorVerificationRow): VerificationView {
  return {
    id: row.id,
    tutorUserId: row.tutorId,
    kind: row.kind,
    evidenceUrl: row.evidenceUrl,
    decision: row.decision,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    reviewerUserId: row.reviewerUserId,
    notes: row.notes,
  };
}
