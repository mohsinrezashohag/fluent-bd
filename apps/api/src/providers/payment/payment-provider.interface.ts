export interface InitiateCheckoutInput {
  /** Our reference for this collection (e.g. payment_transaction id / idempotency key). */
  reference: string;
  amountMinor: number;
  currency: string;
  description?: string;
  returnUrl?: string;
}

export interface CheckoutSession {
  providerRef: string;
  /** Hosted/redirect URL — card/PAN data never touches our servers (CLAUDE.md §6.5). */
  redirectUrl: string;
}

export type PaymentEventType = 'payment.paid' | 'payment.failed';

export interface PaymentWebhookEvent {
  id: string;
  type: PaymentEventType;
  reference: string;
  providerRef: string;
  amountMinor: number;
  currency: string;
  /** ISO-8601 issue time of the event (used for replay-window checks). */
  occurredAt: string;
}

/** Header name carrying the webhook signature (mirrors common gateway conventions). */
export const PAYMENT_WEBHOOK_SIGNATURE_HEADER = 'x-fluentbd-signature';

/**
 * Vendor-agnostic collection gateway (TD §1.4: PaymentProvider).
 * COLLECTION ONLY — paying tutors out is a separate capability (DisbursementProvider, §6.4).
 */
export interface PaymentProvider {
  readonly name: string;
  initiateCheckout(input: InitiateCheckoutInput): Promise<CheckoutSession>;
  /**
   * Verify a webhook's signature + freshness and return the parsed event. MUST be called
   * before any credit is applied (CLAUDE.md §6.7). Throws if the signature is invalid/expired.
   */
  verifyWebhook(rawBody: string, signatureHeader: string): PaymentWebhookEvent;
}
