/**
 * Referral lifecycle (TD §2.10). `pending` = code issued, no referee yet; `redeemed` = a referee is
 * linked and we're awaiting the qualifying event (their first completed lesson); `granted` = the bonus
 * has been posted to the referrer's wallet. The transition redeemed → granted happens once, gated by
 * the ledger idempotency key (CLAUDE.md §6) and the `granted` status flip.
 */
export const REWARD_STATUS = {
  PENDING: 'pending',
  REDEEMED: 'redeemed',
  GRANTED: 'granted',
} as const;

/** Pilot reward to the referrer: 50.00 BDT in integer minor units (CLAUDE.md §6.3 — never floats). */
export const REFERRAL_REWARD_MINOR = 5000;

/** Pilot single market — referral bonuses are credited in BDT (TD §0.2; data-driven later). */
export const DEFAULT_CURRENCY = 'BDT';
