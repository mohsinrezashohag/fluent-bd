import {
  Body,
  Controller,
  Delete,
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
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { BookingsService, type BookingView } from './bookings.service';
import type { BookingStatus } from './bookings.repository';
import { CreateBookingDto } from './dto/create-booking.dto';
import { BookingViewDto } from './dto/matching.response.dto';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const BOOKING_STATUSES: BookingStatus[] = ['booked', 'cancelled', 'completed', 'no_show'];

/** A learner's bookings (TD §3.2). Keyed by the authenticated user (§7). */
@ApiTags('matching')
@ApiBearerAuth()
@Controller('bookings')
@UseGuards(JwtAuthGuard)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @ApiOperation({ summary: 'Create a booking with a tutor.' })
  @ApiEnvelope(BookingViewDto, { created: true })
  @Post()
  async create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<BookingView>> {
    return { data: await this.bookings.create(user.id, dto) };
  }

  @ApiOperation({ summary: 'Cancel a booking.' })
  @ApiEnvelope(BookingViewDto)
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ApiResponse<BookingView>> {
    return { data: await this.bookings.cancel(user.id, id) };
  }

  @ApiOperation({ summary: "List the learner's bookings." })
  @ApiEnvelope(BookingViewDto, { isArray: true })
  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<BookingView[]>> {
    const limit = clampLimit(limitRaw);
    const statusFilter = BOOKING_STATUSES.find((s) => s === status);
    const result = await this.bookings.list(user.id, statusFilter, limit, cursor ?? null);
    return {
      data: result.bookings,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
