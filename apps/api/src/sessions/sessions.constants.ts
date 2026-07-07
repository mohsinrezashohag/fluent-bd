/** Session lifecycle vocabulary (TD §2.5). The `ai` type is a dormant Stage-2 slot — not built. */
export const SESSION_TYPE = {
  HUMAN_1ON1: 'human_1on1',
  GROUP: 'group',
  AI: 'ai',
} as const;

export const SESSION_STATUS = {
  ACTIVE: 'active',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
} as const;

export const SESSION_MODE = {
  VIDEO: 'video',
  AUDIO: 'audio',
} as const;

export const SESSION_OUTCOME = {
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;

/**
 * PILOT PRICING (flagged): there is no per-tutor/tier rate column yet, so a human_1on1 lesson is
 * priced from constants — gross = rate × metered minutes, platform fee = gross × commission, tutor
 * net = gross − fee. Production sources the rate from the tutor's tier / a product. Money is integer
 * minor units, single market BDT (CLAUDE.md §6.3, TD §2.11).
 */
export const SESSION_RATE_PER_MINUTE_MINOR = 1000; // 10.00 BDT / minute
export const PLATFORM_COMMISSION_BP = 2000; // 20% in basis points
export const DEFAULT_CURRENCY = 'BDT';
