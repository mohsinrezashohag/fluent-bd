export interface DisburseInput {
  /** Idempotency/reference for this payout leg (e.g. payout id). */
  reference: string;
  amountMinor: number;
  currency: string;
  /** Opaque recipient handle (e.g. tutor's bKash MSISDN token / bank ref) — never card data. */
  recipientRef: string;
  method?: string;
}

export type DisbursementStatus = 'pending' | 'sent' | 'failed';

export interface DisbursementResult {
  providerRef: string;
  status: DisbursementStatus;
}

/**
 * Vendor-agnostic payout rail (TD §1.4: DisbursementProvider). DISBURSEMENT ONLY — a separate
 * capability from collection (CLAUDE.md §6.4); tutor payouts route here, never through the
 * PaymentProvider.
 */
export interface DisbursementProvider {
  readonly name: string;
  disburse(input: DisburseInput): Promise<DisbursementResult>;
  getStatus(providerRef: string): Promise<DisbursementStatus>;
}
