import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { DEV_PAYMENT_WEBHOOK_SECRET } from '../../config/configuration';
import {
  CheckoutSession,
  InitiateCheckoutInput,
  PaymentEventType,
  PaymentProvider,
  PaymentWebhookEvent,
} from './payment-provider.interface';
import { WebhookSigner } from './webhook-signature';

export interface SignedWebhook {
  rawBody: string;
  signature: string;
  event: PaymentWebhookEvent;
}

export interface SimulatePaymentInput {
  reference: string;
  amountMinor: number;
  currency: string;
  outcome?: 'paid' | 'failed';
}

/**
 * Dev collection adapter. `initiateCheckout` returns a redirect pointing at the local
 * "simulate" dev endpoint instead of a real gateway. `simulate()` produces a properly SIGNED
 * webhook so the exact verification path production uses (CLAUDE.md §6.7) is exercised locally.
 */
@Injectable()
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';
  private readonly logger = new Logger(MockPaymentProvider.name);
  private readonly signer: WebhookSigner;

  constructor(config: ConfigService) {
    const secret = config.get<string>('payment.webhookSecret', DEV_PAYMENT_WEBHOOK_SECRET);
    const tolerance = config.get<number>('payment.webhookTimestampToleranceSec', 300);
    this.signer = new WebhookSigner(secret, tolerance);
  }

  async initiateCheckout(input: InitiateCheckoutInput): Promise<CheckoutSession> {
    const providerRef = `mock_${randomUUID()}`;
    this.logger.log(
      `Checkout initiated ref=${input.reference} amount=${input.amountMinor} ${input.currency}`,
    );
    const redirectUrl =
      `/api/v1/dev/payments/simulate?ref=${encodeURIComponent(input.reference)}` +
      `&providerRef=${providerRef}`;
    return { providerRef, redirectUrl };
  }

  verifyWebhook(rawBody: string, signatureHeader: string): PaymentWebhookEvent {
    if (!this.signer.verify(rawBody, signatureHeader)) {
      throw new UnauthorizedException('Invalid or expired payment webhook signature.');
    }
    return JSON.parse(rawBody) as PaymentWebhookEvent;
  }

  /** Build a signed webhook for a simulated outcome (dev only). */
  simulate(input: SimulatePaymentInput, nowMs: number = Date.now()): SignedWebhook {
    const type: PaymentEventType = input.outcome === 'failed' ? 'payment.failed' : 'payment.paid';
    const event: PaymentWebhookEvent = {
      id: `evt_${randomUUID()}`,
      type,
      reference: input.reference,
      providerRef: `mock_${randomUUID()}`,
      amountMinor: input.amountMinor,
      currency: input.currency,
      occurredAt: new Date(nowMs).toISOString(),
    };
    const rawBody = JSON.stringify(event);
    const signature = this.signer.sign(rawBody, nowMs);
    this.logger.log(`Simulated ${type} ref=${input.reference} (signed webhook produced)`);
    return { rawBody, signature, event };
  }
}
