import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../identity/guards/roles.guard';
import type { RequestUser } from '../identity/types';
import { ProgressViewDto } from './dto/engagement.response.dto';
import { ProgressService, type ProgressView } from './progress.service';

/** A learner's own progress (TD §3.2 `GET /me/progress`). Owner-scoped by the authenticated user;
 *  works with human lessons today (the AI band/feedback slots stay dormant — §2). */
@ApiTags('engagement')
@ApiBearerAuth()
@Controller('me/progress')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ProgressController {
  constructor(private readonly progress: ProgressService) {}

  @ApiOperation({ summary: "Get the current learner's progress." })
  @ApiEnvelope(ProgressViewDto)
  @Get()
  async me(@CurrentUser() user: RequestUser): Promise<ApiResponse<ProgressView>> {
    return { data: await this.progress.get(user.id) };
  }
}
