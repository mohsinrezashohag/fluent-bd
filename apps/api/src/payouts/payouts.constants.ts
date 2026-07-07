/** payout lifecycle (TD §2.8). pending → sent | failed (failed is retryable). */
export const PAYOUT_STATUS = {
  PENDING: 'pending',
  SENT: 'sent',
  FAILED: 'failed',
} as const;

/** payout_run lifecycle. */
export const RUN_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  DONE: 'done',
  FAILED: 'failed',
} as const;

/** Default disbursement method/rail for the pilot market (paid via DisbursementProvider, §6.4). */
export const DEFAULT_DISBURSEMENT_METHOD = 'bkash';
