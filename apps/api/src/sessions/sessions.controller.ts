import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import type { JoinToken } from '../providers/media/media-provider.interface';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { CreateSessionDto } from './dto/create-session.dto';
import { EndSessionDto } from './dto/end-session.dto';
import {
  EndResultDto,
  JoinTokenViewDto,
  RecordingViewDto,
  ReviewViewDto,
  SessionViewDto,
  StartedSessionDto,
} from './dto/sessions.response.dto';
import { SubmitReviewDto } from './dto/submit-review.dto';
import { ReviewsService, type ReviewView } from './reviews.service';
import {
  SessionsService,
  type EndResult,
  type SessionView,
  type StartedSession,
} from './sessions.service';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Live human_1on1 sessions (TD §3.2). Every route is for an authenticated participant (or staff);
 *  per-resource authorization is enforced in the service. */
@ApiTags('sessions')
@ApiBearerAuth()
@Controller('sessions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly reviews: ReviewsService,
  ) {}

  @ApiOperation({ summary: 'Start a live session and get a join token.' })
  @ApiEnvelope(StartedSessionDto, { created: true })
  @Post()
  async start(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateSessionDto,
  ): Promise<ApiResponse<StartedSession>> {
    return { data: await this.sessions.start(user.id, dto) };
  }

  @ApiOperation({ summary: 'Join an existing session.' })
  @ApiEnvelope(JoinTokenViewDto)
  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  async join(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<JoinToken & { roomId: string }>> {
    return { data: await this.sessions.join(actor(user), id) };
  }

  @ApiOperation({ summary: 'End a session and charge for it.' })
  @ApiEnvelope(EndResultDto)
  @Post(':id/end')
  @HttpCode(HttpStatus.OK)
  async end(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: EndSessionDto,
  ): Promise<ApiResponse<EndResult>> {
    return { data: await this.sessions.end(actor(user), id, dto.outcome ?? 'completed') };
  }

  @ApiOperation({ summary: 'Refund a session charge.' })
  @ApiEnvelope(EndResultDto)
  @Post(':id/refund')
  @HttpCode(HttpStatus.OK)
  async refund(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<EndResult>> {
    return { data: await this.sessions.refund(actor(user), id) };
  }

  @ApiOperation({ summary: 'Submit a review for a session.' })
  @ApiEnvelope(ReviewViewDto)
  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  async review(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SubmitReviewDto,
  ): Promise<ApiResponse<ReviewView>> {
    return { data: await this.reviews.submit(id, user.id, dto) };
  }

  @ApiOperation({ summary: 'Get a signed recording URL for a session.' })
  @ApiEnvelope(RecordingViewDto)
  @Get(':id/recording')
  async recording(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<{ recordingUrl: string | null }>> {
    return { data: await this.sessions.recording(actor(user), id) };
  }

  @ApiOperation({ summary: 'Get a single session by id.' })
  @ApiEnvelope(SessionViewDto)
  @Get(':id')
  async getOne(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<SessionView>> {
    return { data: await this.sessions.getOne(actor(user), id) };
  }

  @ApiOperation({ summary: "List the current user's sessions." })
  @ApiEnvelope(SessionViewDto, { isArray: true })
  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<SessionView[]>> {
    const limit = clampLimit(limitRaw);
    const result = await this.sessions.list(user.id, limit, cursor ?? null);
    return {
      data: result.sessions,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }
}

function actor(user: RequestUser): { id: string; roles: string[] } {
  return { id: user.id, roles: user.roles };
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
