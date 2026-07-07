import { Body, Controller, Headers, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { PaymentInitiationDto } from './dto/payments.response.dto';
import { TopupDto } from './dto/topup.dto';
import { TopupService, type TopupInitiation } from './topup.service';

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentsController {
  constructor(private readonly topup: TopupService) {}

  @Post('topup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Top up the wallet; returns the gateway redirect.' })
  @ApiEnvelope(PaymentInitiationDto)
  async initiateTopup(
    @CurrentUser() user: RequestUser,
    @Body() dto: TopupDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ): Promise<ApiResponse<TopupInitiation>> {
    return { data: await this.topup.initiate(user.id, dto.productId, idempotencyKey) };
  }
}
