import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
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
import { Roles } from './decorators/roles.decorator';
import { CreateTutorApplicationDto } from './dto/create-tutor-application.dto';
import { SubmitVerificationDto } from './dto/submit-verification.dto';
import { TutorProfileViewDto, TutorVerificationViewDto } from './dto/tutor.response.dto';
import { UpdateTutorProfileDto } from './dto/update-tutor-profile.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { TutorService, type TutorProfileResult } from './tutor.service';
import { TutorVerificationService } from './tutor-verification.service';
import type { TutorVerificationRow } from './tutor-verifications.repository';
import type { RequestUser } from './types';

const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_EVIDENCE_BYTES = 100 * 1024 * 1024;

interface TutorProfileView {
  userId: string;
  status: string;
  headline: string | null;
  bio: string | null;
  accentId: string | null;
  introVideoUrl: string | null;
  kidsApproved: boolean;
  verifiedBand: string | null;
  ratingAvg: string;
  ratingCount: number;
  trackIds: string[];
}

interface VerificationView {
  id: string;
  tutorUserId: string;
  kind: string;
  evidenceUrl: string | null;
  decision: string;
  decidedAt: string | null;
  notes: string | null;
}

/**
 * Tutor supply-side onboarding (TD §3.2). `POST /tutor/applications` is open to any authenticated
 * user (it grants the `tutor` role); the self-management routes require it. Profiles start `pending`
 * and are not discoverable until verified.
 */
@ApiTags('identity')
@ApiBearerAuth()
@Controller('tutor')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TutorController {
  constructor(
    private readonly tutors: TutorService,
    private readonly verifications: TutorVerificationService,
  ) {}

  @ApiOperation({ summary: 'Apply as a tutor (grants the tutor role).' })
  @ApiEnvelope(TutorProfileViewDto, { created: true })
  @Post('applications')
  @UseInterceptors(FileInterceptor('introVideo', { limits: { fileSize: MAX_VIDEO_BYTES } }))
  async apply(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateTutorApplicationDto,
    @UploadedFileParam() introVideo?: UploadedFile,
  ): Promise<ApiResponse<TutorProfileView>> {
    const video = introVideo
      ? {
          buffer: introVideo.buffer,
          mimetype: introVideo.mimetype,
          originalName: introVideo.originalname,
          size: introVideo.size,
        }
      : undefined;
    return { data: toView(await this.tutors.apply(user.id, dto, video)) };
  }

  @ApiOperation({ summary: "Get the current tutor's own profile and status." })
  @ApiEnvelope(TutorProfileViewDto)
  @Get('me')
  @Roles('tutor')
  async me(@CurrentUser() user: RequestUser): Promise<ApiResponse<TutorProfileView>> {
    return { data: toView(await this.tutors.getProfile(user.id)) };
  }

  @ApiOperation({ summary: "Update the current tutor's profile." })
  @ApiEnvelope(TutorProfileViewDto)
  @Patch('me')
  @Roles('tutor')
  async update(
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateTutorProfileDto,
  ): Promise<ApiResponse<TutorProfileView>> {
    return { data: toView(await this.tutors.updateProfile(user.id, dto)) };
  }

  @ApiOperation({ summary: 'Submit a tutor verification (certificate or assessment).' })
  @ApiEnvelope(TutorVerificationViewDto, { created: true })
  @Post('me/verifications')
  @Roles('tutor')
  @UseInterceptors(FileInterceptor('evidence', { limits: { fileSize: MAX_EVIDENCE_BYTES } }))
  async submitVerification(
    @CurrentUser() user: RequestUser,
    @Body() dto: SubmitVerificationDto,
    @UploadedFileParam() evidence?: UploadedFile,
  ): Promise<ApiResponse<VerificationView>> {
    if (!evidence) {
      throw new BadRequestException({
        code: 'evidence_required',
        message: 'A certificate or recorded-assessment file is required.',
      });
    }
    return { data: toVerificationView(await this.verifications.submit(user.id, dto, evidence)) };
  }
}

function toView({ profile, trackIds }: TutorProfileResult): TutorProfileView {
  return {
    userId: profile.userId,
    status: profile.status,
    headline: profile.headline,
    bio: profile.bio,
    accentId: profile.accentId,
    introVideoUrl: profile.introVideoUrl,
    kidsApproved: profile.kidsApproved,
    verifiedBand: profile.verifiedBand,
    ratingAvg: profile.ratingAvg,
    ratingCount: profile.ratingCount,
    trackIds,
  };
}

function toVerificationView(row: TutorVerificationRow): VerificationView {
  return {
    id: row.id,
    tutorUserId: row.tutorId,
    kind: row.kind,
    evidenceUrl: row.evidenceUrl,
    decision: row.decision,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    notes: row.notes,
  };
}
