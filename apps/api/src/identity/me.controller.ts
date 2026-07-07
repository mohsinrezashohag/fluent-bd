import { Controller, Get, NotFoundException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse, AuthUser } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { toAuthUser } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { AuthUserDto } from './dto/auth.response.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import type { RequestUser } from './types';
import { UsersRepository } from './users.repository';

/** Current-user profile (TD §3.2 `GET /me`). Demonstrates the guard chain: JwtAuthGuard authenticates,
 *  RolesGuard would enforce any `@Roles(...)` (none here ⇒ any authenticated user). */
@ApiTags('identity')
@ApiBearerAuth()
@Controller('me')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MeController {
  constructor(private readonly users: UsersRepository) {}

  @Get()
  @ApiOperation({ summary: 'Get the authenticated user’s profile.' })
  @ApiEnvelope(AuthUserDto)
  async me(@CurrentUser() current: RequestUser): Promise<ApiResponse<AuthUser>> {
    const user = await this.users.findById(current.id);
    if (!user) {
      throw new NotFoundException({ code: 'user_not_found', message: 'User no longer exists.' });
    }
    const roles = await this.users.getRoles(user.id);
    return { data: toAuthUser(user, roles) };
  }
}
