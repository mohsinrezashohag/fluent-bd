import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { MarkNotificationDto } from './dto/mark-notification.dto';
import { NotificationViewDto } from './dto/engagement.response.dto';
import { NotificationsService, type NotificationView } from './notifications.service';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** A user's own notifications (TD §3.2). Read-only over what the outbox handlers queue; owner-scoped
 *  by the authenticated user (CLAUDE.md §9/§10). */
@ApiTags('engagement')
@ApiBearerAuth()
@Controller('me/notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @ApiOperation({ summary: "List the current user's notifications." })
  @ApiEnvelope(NotificationViewDto, { isArray: true })
  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Query('unread') unread?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<NotificationView[]>> {
    const limit = clampLimit(limitRaw);
    const result = await this.notifications.list(user.id, unread === 'true', limit, cursor ?? null);
    return {
      data: result.notifications,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }

  @ApiOperation({ summary: 'Mark a notification as read or unread.' })
  @ApiEnvelope(NotificationViewDto)
  @Patch(':id')
  async markRead(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MarkNotificationDto,
  ): Promise<ApiResponse<NotificationView>> {
    return { data: await this.notifications.markRead(user.id, id, dto.read ?? true) };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
