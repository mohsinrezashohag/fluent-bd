import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { Roles } from '../identity/decorators/roles.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { AvailabilityService, type AvailabilityView } from './availability.service';
import { SetAvailabilityDto } from './dto/set-availability.dto';
import { AvailabilityViewDto } from './dto/tutor-availability.response.dto';

/** A tutor's own availability (TD §3.2 `PUT /tutor/me/availability`). Staff RBAC: the `tutor` role. */
@ApiTags('matching')
@ApiBearerAuth()
@Controller('tutor/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('tutor')
export class TutorAvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @ApiOperation({ summary: "Set the current tutor's availability." })
  @ApiEnvelope(AvailabilityViewDto)
  @Put('availability')
  async set(
    @CurrentUser() user: RequestUser,
    @Body() dto: SetAvailabilityDto,
  ): Promise<ApiResponse<AvailabilityView>> {
    return { data: await this.availability.setAvailability(user.id, dto) };
  }

  @ApiOperation({ summary: "Get the current tutor's availability." })
  @ApiEnvelope(AvailabilityViewDto)
  @Get('availability')
  async get(@CurrentUser() user: RequestUser): Promise<ApiResponse<AvailabilityView>> {
    return { data: await this.availability.getAvailability(user.id) };
  }
}
