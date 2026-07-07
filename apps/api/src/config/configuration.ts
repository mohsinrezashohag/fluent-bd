import { resolveProvidersMode } from '../providers/providers.mode';

/** Dev-only placeholder secret for locally simulated payment webhooks (not a real credential). */
export const DEV_PAYMENT_WEBHOOK_SECRET = 'dev-mock-payment-secret';

/**
 * Typed application configuration loaded by `@nestjs/config` (CLAUDE.md §10: no secrets in code).
 * Values are validated at startup by `validateEnv` (see env.validation.ts); the defaults below
 * only apply to vars that have a safe dev placeholder. Real vendor/DB/auth credentials are
 * injected via environment variables in live and never committed.
 */
export default () => ({
  database: {
    url: process.env.DATABASE_URL,
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET,
  },
  providers: {
    mode: resolveProvidersMode(process.env.PROVIDERS),
  },
  payment: {
    webhookSecret: process.env.MOCK_PAYMENT_WEBHOOK_SECRET ?? DEV_PAYMENT_WEBHOOK_SECRET,
    webhookTimestampToleranceSec: Number(process.env.PAYMENT_WEBHOOK_TOLERANCE_SEC ?? 300),
  },
  storage: {
    localDir: process.env.STORAGE_LOCAL_DIR ?? './storage',
    publicBaseUrl: process.env.STORAGE_PUBLIC_BASE_URL ?? '',
  },
  async: {
    // Outbox relay poll interval (ms). 0 disables the in-process loop (e.g. when a BullMQ job
    // drives `runOnce`); the loop is also skipped under NODE_ENV=test.
    relayPollMs: Number(process.env.ASYNC_RELAY_POLL_MS ?? 5000),
  },
});
