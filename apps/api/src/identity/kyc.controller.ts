import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UploadedFile as UploadedFileParam,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import type { UploadedFile } from '../common/uploaded-file';
import { CurrentUser } from './decorators/current-user.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { KycReviewService, type OwnKycView } from './kyc-review.service';
import { OwnKycViewDto } from './dto/kyc.response.dto';
import { SubmitKycDto } from './dto/submit-kyc.dto';
import type { RequestUser } from './types';

const MAX_DOC_BYTES = 25 * 1024 * 1024; // 25 MB

/**
 * A user's own KYC (TD §2.2). Submit a government ID document (stored via the StorageProvider) and read
 * back only your OWN status — the document pointer is never exposed here. Staff review lives under
 * `/admin/kyc` (restricted read of the document). Any authenticated user may submit; in the pilot it is
 * tutors who must, to pass the payout gate.
 */
@ApiTags('identity')
@ApiBearerAuth()
@Controller('me/kyc')
@UseGuards(JwtAuthGuard, RolesGuard)
export class KycController {
  constructor(private readonly kyc: KycReviewService) {}

  @ApiOperation({ summary: 'Submit a KYC document for the current user.' })
  @ApiEnvelope(OwnKycViewDto, { created: true })
  @Post()
  @UseInterceptors(FileInterceptor('document', { limits: { fileSize: MAX_DOC_BYTES } }))
  async submit(
    @CurrentUser() user: RequestUser,
    @Body() dto: SubmitKycDto,
    @UploadedFileParam() document?: UploadedFile,
  ): Promise<ApiResponse<OwnKycView>> {
    if (!document) {
      throw new BadRequestException({
        code: 'document_required',
        message: 'A KYC document file is required.',
      });
    }
    return { data: await this.kyc.submit(user.id, dto, document) };
  }

  @ApiOperation({ summary: "Get the current user's own KYC status." })
  @ApiEnvelope(OwnKycViewDto)
  @Get()
  async own(@CurrentUser() user: RequestUser): Promise<ApiResponse<OwnKycView | null>> {
    return { data: await this.kyc.getOwnStatus(user.id) };
  }
}
