import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { ApiResponse } from '@fluentbd/shared';
import { ApiEnvelope } from '../common/swagger/api-envelope.decorator';
import { PAYMENT_WEBHOOK_SIGNATURE_HEADER } from '../providers/payment/payment-provider.interface';
import { TopupService } from './topup.service';

/**
 * Inbound payment webhooks (server-to-server). PUBLIC route — authentication is the signature, not a
 * JWT. The raw request body is read for signature verification (CLAUDE.md §6.7); rawBody capture is
 * enabled in main.ts.
 */
@ApiTags('payments')
@Controller('webhooks/payments')
export class WebhooksController {
  constructor(private readonly topup: TopupService) {}

  @ApiOperation({ summary: 'Receive a signed payment webhook from a provider.' })
  @ApiEnvelope()
  @Post(':provider')
  @HttpCode(HttpStatus.OK)
  async receive(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest<Request>,
  ): Promise<ApiResponse<{ received: true }>> {
    const rawBody = req.rawBody?.toString('utf8') ?? '';
    const signature = (req.headers[PAYMENT_WEBHOOK_SIGNATURE_HEADER] as string | undefined) ?? '';
    await this.topup.handleWebhook(provider, rawBody, signature);
    return { data: { received: true } };
  }
}
