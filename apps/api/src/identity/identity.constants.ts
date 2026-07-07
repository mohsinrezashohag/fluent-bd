/** OTP + token + rate-limit tuning. Kept in one place so the policy is easy to review. */
export const OTP_CODE_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60 * 1000; // a code is valid for 5 minutes
export const OTP_MAX_ATTEMPTS = 5; // verify attempts per code before it is burned
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // min gap between requests for one phone
export const OTP_MAX_PER_WINDOW = 5; // max requests per phone per window
export const OTP_RATE_WINDOW_MS = 60 * 60 * 1000; // the rolling rate-limit window (1h)

export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** Reflector metadata key for the `@Roles(...)` decorator (RBAC guard). */
export const ROLES_KEY = 'identity:required-roles';

/** Default role granted to a brand-new user on first successful verify. */
export const DEFAULT_ROLE = 'learner';

/** Audit-log action codes for privileged account actions (CLAUDE.md §10). */
export const AUDIT_ACTION_USER_SUSPENDED = 'user.suspended';
export const AUDIT_ACTION_USER_REINSTATED = 'user.reinstated';
