import { Body, Controller, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { Roles } from '../identity/decorators/roles.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { PresenceService } from './presence.service';
import { SetPresenceDto } from './dto/set-presence.dto';
import { PresenceViewDto } from './dto/tutor-availability.response.dto';

/** A tutor's live presence heartbeat (TD §2.4). RBAC: the `tutor` role. */
@ApiTags('matching')
@ApiBearerAuth()
@Controller('tutor/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('tutor')
export class TutorPresenceController {
  constructor(private readonly presence: PresenceService) {}

  @ApiOperation({ summary: "Update the current tutor's online presence." })
  @ApiEnvelope(PresenceViewDto)
  @Put('presence')
  async set(
    @CurrentUser() user: RequestUser,
    @Body() dto: SetPresenceDto,
  ): Promise<ApiResponse<{ online: boolean }>> {
    await this.presence.setOnline(user.id, dto.online);
    return { data: { online: dto.online } };
  }
}
