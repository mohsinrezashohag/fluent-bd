/** The seeded ledger account codes (db:seed). Referenced by exact code when posting (CLAUDE.md §6). */
export const LEDGER_ACCOUNT = {
  USER_WALLET: 'user_wallet',
  PLATFORM_REVENUE: 'platform_revenue',
  TUTOR_PAYABLE: 'tutor_payable',
  GATEWAY_CLEARING: 'gateway_clearing',
  TAX_PAYABLE: 'tax_payable',
  PROMO: 'promo',
} as const;

/** Ledger entry types (data, not an enum — extensible per CLAUDE.md §8). */
export const ENTRY_TYPE = {
  TOPUP: 'topup',
  LESSON_SPEND: 'lesson_spend',
  REFUND: 'refund',
  BONUS: 'bonus',
  PAYOUT: 'payout',
  FEE: 'fee',
  TAX: 'tax',
} as const;

/** Polymorphic ledger ref types. */
export const REF_TYPE = {
  PAYMENT_TRANSACTION: 'payment_transaction',
  SESSION: 'session',
  PAYOUT: 'payout',
  REFERRAL: 'referral',
  ORG_SUBSCRIPTION: 'org_subscription',
} as const;

/**
 * tutor_earnings lifecycle (TD §2.8). `accrued` and `held` are both OWED (counted in tutor_payable);
 * `paid` is settled by a payout; `reversed` is refunded/cancelled (net already reversed in ledger).
 * Reconciliation: tutor_payable balance = Σ net of earnings with status ∈ {accrued, held}.
 */
export const EARNING_STATUS = {
  ACCRUED: 'accrued',
  PAID: 'paid',
  HELD: 'held', // owed but withheld from payout (e.g. KYC pending)
  REVERSED: 'reversed', // refunded/cancelled
} as const;

/** Entitlement kinds (TD §2.7). lesson_pack/bundle carry remaining_units; pass carries expires_at. */
export const ENTITLEMENT_KIND = {
  LESSON_PACK: 'lesson_pack',
  PASS: 'pass',
  BUNDLE: 'bundle',
  SEAT: 'seat',
} as const;

/** purchases lifecycle. A purchase is `completed` once its payment is confirmed and the entitlement issued. */
export const PURCHASE_STATUS = {
  PENDING: 'pending',
  COMPLETED: 'completed',
} as const;

/**
 * ENTITLEMENT ACCOUNTING — the single agreed treatment for prepaid packs/passes (CLAUDE.md §6).
 * `PurchaseService` and `LessonChargeService` MUST stay consistent with this:
 *
 *   • PURCHASE (pack/pass): the full gross is recognised to `platform_revenue`
 *       debit gateway_clearing / credit platform_revenue.
 *   • CONSUMPTION (entitlement-funded lesson): the tutor's net is reclassified out of platform_revenue
 *       into tutor_payable — debit platform_revenue / credit tutor_payable — leaving the platform fee.
 *
 * Over a pack's lessons `platform_revenue` nets down to the total fees and `tutor_payable` accrues the
 * total nets, so the purchase → charge round-trip reconciles to zero.
 *
 * PRODUCTION REFINEMENT (deferred): recognise purchase proceeds to a `deferred_revenue` LIABILITY and
 * move them to platform_revenue only on consumption (revenue recognised when earned). The pilot uses
 * platform_revenue directly to stay within the six seeded ledger accounts — flagged here, in one place.
 */
export const ENTITLEMENT_ACCOUNTING =
  'platform_revenue@purchase; reclassify-to-tutor_payable@consume';
