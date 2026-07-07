import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import { ReviewViewDto } from './dto/sessions.response.dto';
import { ReviewsService, type ReviewView } from './reviews.service';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** A tutor's received reviews (TD §3.2 `GET /tutors/:id/reviews`). Reviews are sessions-owned, so the
 *  sessions context serves this read; cursor-paginated (CLAUDE.md §9). */
@ApiTags('sessions')
@ApiBearerAuth()
@Controller('tutors')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @ApiOperation({ summary: "List a tutor's received reviews." })
  @ApiEnvelope(ReviewViewDto, { isArray: true })
  @Get(':id/reviews')
  async list(
    @Param('id', new ParseUUIDPipe()) tutorId: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<ReviewView[]>> {
    const limit = clampLimit(limitRaw);
    const result = await this.reviews.listForTutor(tutorId, limit, cursor ?? null);
    return {
      data: result.reviews,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
