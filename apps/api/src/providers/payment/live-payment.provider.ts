import { Injectable, NotImplementedException } from '@nestjs/common';
import {
  CheckoutSession,
  InitiateCheckoutInput,
  PaymentProvider,
  PaymentWebhookEvent,
} from './payment-provider.interface';

/**
 * Live collection gateway (SSLCommerz / aamarPay / ShurjoPay). STUB — never guess gateway
 * request/response/signature formats (CLAUDE.md §11.2); implement against the vendor's official
 * signed-webhook docs and verify signatures before crediting anything (§6.7).
 */
@Injectable()
export class LivePaymentProvider implements PaymentProvider {
  readonly name = 'live-payment';

  initiateCheckout(_input: InitiateCheckoutInput): Promise<CheckoutSession> {
    throw new NotImplementedException(
      'LivePaymentProvider.initiateCheckout is not implemented yet.',
    );
  }

  verifyWebhook(_rawBody: string, _signatureHeader: string): PaymentWebhookEvent {
    throw new NotImplementedException('LivePaymentProvider.verifyWebhook is not implemented yet.');
  }
}
