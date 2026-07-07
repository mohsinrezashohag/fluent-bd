import { Body, Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiResponse } from '@fluentbd/shared';
import { PAYMENT_WEBHOOK_SIGNATURE_HEADER } from './payment-provider.interface';
import { MockPaymentProvider, SignedWebhook } from './mock-payment.provider';
import { SimulatePaymentDto } from './dev-payments.dto';

interface SimulatePaidResponse {
  signatureHeader: string;
  signature: string;
  rawBody: string;
  event: SignedWebhook['event'];
  /** Where a real gateway would POST this — replay it against the payments webhook once built. */
  deliverTo: string;
}

/**
 * DEV-ONLY utility (registered only when PROVIDERS=dev — see ProvidersModule). Simulates a
 * gateway completing a payment by producing a correctly SIGNED webhook, so the production
 * verification path (CLAUDE.md §6.7) can be exercised locally without a real gateway. This is
 * never registered in live mode, so it can never become a back-door around the ledger.
 */
@ApiTags('dev')
@Controller('dev/payments')
export class DevPaymentsController {
  constructor(private readonly payment: MockPaymentProvider) {}

  @ApiOperation({ summary: 'Dev-only: produce a signed payment webhook for local testing.' })
  @Post('simulate')
  simulatePaid(@Body() dto: SimulatePaymentDto): ApiResponse<SimulatePaidResponse> {
    const signed = this.payment.simulate({
      reference: dto.reference,
      amountMinor: dto.amountMinor,
      currency: dto.currency,
      outcome: dto.outcome,
    });
    return {
      data: {
        signatureHeader: PAYMENT_WEBHOOK_SIGNATURE_HEADER,
        signature: signed.signature,
        rawBody: signed.rawBody,
        event: signed.event,
        deliverTo: '/api/v1/webhooks/payments/mock',
      },
    };
  }
}
