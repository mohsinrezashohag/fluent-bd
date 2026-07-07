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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { Roles } from './decorators/roles.decorator';
import { DecideKycDto } from './dto/decide-kyc.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { KycReviewService, type StaffKycView } from './kyc-review.service';
import type { KycRecordRow } from './kyc.service';
import type { RequestUser } from './types';

interface KycListView {
  id: string;
  userId: string;
  docType: string;
  status: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

/** Staff review of KYC records (TD §2.2). RBAC: staff only. The document url is exposed ONLY here
 *  (restricted read) and decisions are audit-logged inside the service. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminKycController {
  constructor(private readonly kyc: KycReviewService) {}

  @ApiOperation({ summary: 'List pending KYC records for staff review.' })
  @ApiEnvelope(undefined, { isArray: true })
  @Get('kyc')
  async list(): Promise<ApiResponse<KycListView[]>> {
    return { data: (await this.kyc.listPending()).map(toListView) };
  }

  @ApiOperation({ summary: 'Get a single KYC record for staff review.' })
  @ApiEnvelope()
  @Get('kyc/:id')
  async get(@Param('id', new ParseUUIDPipe()) id: string): Promise<ApiResponse<StaffKycView>> {
    return { data: await this.kyc.getForStaff(id) };
  }

  @ApiOperation({ summary: 'Record a staff decision on a KYC record.' })
  @ApiEnvelope()
  @Post('kyc/:id/decision')
  @HttpCode(HttpStatus.OK)
  async decide(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DecideKycDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<{ id: string; status: string }>> {
    return { data: await this.kyc.decide(user.id, id, dto, ip) };
  }
}

function toListView(row: KycRecordRow): KycListView {
  return {
    id: row.id,
    userId: row.userId,
    docType: row.docType,
    status: row.status,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
  };
}
