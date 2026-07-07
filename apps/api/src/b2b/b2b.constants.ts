/**
 * B2B organization vocabulary (TD §2.9). `org_member_role` is per-resource — an `admin` is a member with
 * that role on a SPECIFIC org, never a global RBAC role (CLAUDE.md §7). Mirrors the `org_member_role`
 * enum in schema/b2b.ts.
 */
export const ORG_MEMBER_ROLE = {
  ADMIN: 'admin',
  LEARNER: 'learner',
} as const;

export type OrgMemberRole = (typeof ORG_MEMBER_ROLE)[keyof typeof ORG_MEMBER_ROLE];

/** The roles a member may hold (validated on POST /orgs/:id/members). */
export const ORG_MEMBER_ROLES: readonly string[] = Object.values(ORG_MEMBER_ROLE);

/** organizations.status default — the only state used in the pilot. */
export const ORG_STATUS_ACTIVE = 'active';

/** Member-list pagination bounds (CLAUDE.md §9). */
export const MEMBERS_DEFAULT_LIMIT = 20;
export const MEMBERS_MAX_LIMIT = 100;

// --- Seat billing (TD §2.7/§2.9) -------------------------------------------------------------------

/** org_subscriptions.status lifecycle: `pending` until its invoice is paid, then `active`. */
export const SUBSCRIPTION_STATUS = {
  PENDING: 'pending',
  ACTIVE: 'active',
} as const;

/** Billing periods → days (the seat validity window). */
export const SUBSCRIPTION_PERIODS = { monthly: 30, quarterly: 90, annual: 365 } as const;
export type SubscriptionPeriod = keyof typeof SUBSCRIPTION_PERIODS;
export const SUBSCRIPTION_PERIOD_VALUES: readonly string[] = Object.keys(SUBSCRIPTION_PERIODS);

/**
 * PILOT seat pricing (flagged): a flat per-seat price in integer minor units, single market BDT, no VAT.
 * Production sources price/tax from a plan/product per market (§8). Money is never a float (§6.3).
 */
export const B2B_SEAT_UNIT_PRICE_MINOR = 50000; // 500.00 BDT / seat / period
export const B2B_CURRENCY = 'BDT';

/** Invoice-list pagination bounds. */
export const INVOICES_DEFAULT_LIMIT = 20;
export const INVOICES_MAX_LIMIT = 100;
