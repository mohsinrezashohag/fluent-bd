import { Body, Controller, Headers, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { CurrentUser } from '../identity/decorators/current-user.decorator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import type { RequestUser } from '../identity/types';
import { PaymentInitiationDto } from './dto/payments.response.dto';
import { PurchaseDto } from './dto/purchase.dto';
import { PurchaseService, type PurchaseInitiation } from './purchase.service';

/** Buy a prepaid pack/pass (TD §3.2 `POST /purchases`). Returns the gateway redirect; the entitlement
 *  is issued only after the signed webhook confirms payment. */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('purchases')
@UseGuards(JwtAuthGuard)
export class PurchasesController {
  constructor(private readonly purchase: PurchaseService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Buy a prepaid pack/pass; returns the gateway redirect.' })
  @ApiEnvelope(PaymentInitiationDto)
  async initiatePurchase(
    @CurrentUser() user: RequestUser,
    @Body() dto: PurchaseDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ): Promise<ApiResponse<PurchaseInitiation>> {
    return { data: await this.purchase.initiate(user.id, dto.productId, idempotencyKey) };
  }
}
