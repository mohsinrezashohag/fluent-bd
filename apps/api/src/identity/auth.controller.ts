import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse, AuthSession } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { AuthService, type OtpRequestResult } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import {
  AuthSessionDto,
  LogoutResultDto,
  OtpRequestResultDto,
  TokenPairDto,
} from './dto/auth.response.dto';
import { RefreshDto } from './dto/refresh.dto';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { RequestUser } from './types';

/** Phone-OTP auth endpoints (CLAUDE.md §9 envelope). These are public except logout. */
@ApiTags('identity')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('otp/request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a phone OTP challenge.' })
  @ApiEnvelope(OtpRequestResultDto)
  async requestOtp(@Body() dto: RequestOtpDto): Promise<ApiResponse<OtpRequestResult>> {
    return { data: await this.auth.requestOtp(dto.phone) };
  }

  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify an OTP and issue access + refresh tokens.' })
  @ApiEnvelope(AuthSessionDto)
  async verifyOtp(@Body() dto: VerifyOtpDto): Promise<ApiResponse<AuthSession>> {
    return { data: await this.auth.verifyOtp(dto.phone, dto.code) };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate a refresh token for a new access + refresh pair.' })
  @ApiEnvelope(TokenPairDto)
  async refresh(
    @Body() dto: RefreshDto,
  ): Promise<ApiResponse<{ access: string; refresh: string }>> {
    return { data: await this.auth.refresh(dto.refresh) };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke the current user’s refresh tokens.' })
  @ApiEnvelope(LogoutResultDto)
  logout(@CurrentUser() user: RequestUser): ApiResponse<{ success: true }> {
    this.auth.logout(user.id);
    return { data: { success: true } };
  }
}
