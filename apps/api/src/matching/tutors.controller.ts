import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { DiscoveryService } from './discovery.service';
import { TutorCardViewDto } from './dto/matching.response.dto';
import type { TutorCardView } from './tutor-card';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * Learner-facing tutor discovery (TD §3.2). Verified tutors only, filterable by track/accent/rating
 * and online-now, cursor-paginated (CLAUDE.md §9). Filters use the `?filter[x]=` convention.
 */
@ApiTags('matching')
@ApiBearerAuth()
@Controller('tutors')
@UseGuards(JwtAuthGuard)
export class TutorsController {
  constructor(private readonly discovery: DiscoveryService) {}

  @ApiOperation({ summary: 'Discover verified tutors with filters and pagination.' })
  @ApiEnvelope(TutorCardViewDto, { isArray: true })
  @Get()
  async list(
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
    // Express's qs parser turns `?filter[track]=x` into a nested object (CLAUDE.md §9 `?filter[x]=`).
    @Query('filter') filter?: { track?: string; accent?: string; rating?: string },
    @Query('online') online?: string,
  ): Promise<ApiResponse<TutorCardView[]>> {
    const limit = clampLimit(limitRaw);
    const minRating = filter?.rating !== undefined ? Number(filter.rating) : undefined;
    const result = await this.discovery.discover(
      {
        trackId: asUuid(filter?.track),
        accentId: asUuid(filter?.accent),
        minRating: minRating !== undefined && Number.isFinite(minRating) ? minRating : undefined,
        online: online === 'true',
      },
      limit,
      cursor ?? null,
    );
    return { data: result.tutors, meta: { pagination: { next_cursor: result.nextCursor, limit } } };
  }

  @ApiOperation({ summary: 'Get a single tutor by id.' })
  @ApiEnvelope(TutorCardViewDto)
  @Get(':id')
  async one(@Param('id', new ParseUUIDPipe()) id: string): Promise<ApiResponse<TutorCardView>> {
    return { data: await this.discovery.getOne(id) };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accept a filter value only if it is a UUID, so a malformed filter can't reach a uuid SQL cast. */
function asUuid(value?: string): string | undefined {
  return value && UUID_RE.test(value) ? value : undefined;
}
