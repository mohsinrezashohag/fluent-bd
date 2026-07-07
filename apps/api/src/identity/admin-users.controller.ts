import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { Roles } from './decorators/roles.decorator';
import { AdminUserViewDto } from './dto/admin-user.view.dto';
import { ReinstateUserDto } from './dto/reinstate-user.dto';
import { SuspendUserDto } from './dto/suspend-user.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import type { RequestUser } from './types';
import { UsersAdminService, type AdminUserView } from './users-admin.service';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Back-office user management (TD §3.2). RBAC: staff only — same service, elevated scope (§7/§11.5). */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('staff')
export class AdminUsersController {
  constructor(private readonly users: UsersAdminService) {}

  @ApiOperation({ summary: 'Search users for staff, cursor-paginated.' })
  @ApiEnvelope(AdminUserViewDto, { isArray: true })
  @Get()
  async list(
    @Query('query') query?: string,
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ApiResponse<AdminUserView[]>> {
    const limit = clampLimit(limitRaw);
    const result = await this.users.list(query ?? null, status ?? null, limit, cursor ?? null);
    return {
      data: result.users,
      meta: { pagination: { next_cursor: result.nextCursor, limit } },
    };
  }

  @ApiOperation({ summary: 'Get a single user by id (staff).' })
  @ApiEnvelope(AdminUserViewDto)
  @Get(':id')
  async get(@Param('id', new ParseUUIDPipe()) id: string): Promise<ApiResponse<AdminUserView>> {
    return { data: await this.users.get(id) };
  }

  @ApiOperation({ summary: 'Suspend a user account.' })
  @ApiEnvelope(AdminUserViewDto)
  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SuspendUserDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<AdminUserView>> {
    return { data: await this.users.suspend(user.id, id, dto, ip) };
  }

  @ApiOperation({ summary: 'Reinstate a suspended user account.' })
  @ApiEnvelope(AdminUserViewDto)
  @Post(':id/reinstate')
  @HttpCode(HttpStatus.OK)
  async reinstate(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReinstateUserDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<AdminUserView>> {
    return { data: await this.users.reinstate(user.id, id, dto, ip) };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(Math.max(parsed, 1), MAX_LIMIT);
}
