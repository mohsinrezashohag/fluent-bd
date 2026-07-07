export type ProvidersMode = 'dev' | 'live';

export const PROVIDERS_ENV_KEY = 'PROVIDERS';

/**
 * Resolve the global provider mode from the `PROVIDERS` env switch (CLAUDE.md §7.4 / TD §1.4).
 * Defaults to `dev`. The pilot uses a single global switch; per-market resolution via
 * `market_provider_config` (TD §1.4) is a later, additive evolution of this resolver.
 */
export function resolveProvidersMode(raw: string | undefined): ProvidersMode {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '' || value === 'dev') return 'dev';
  if (value === 'live') return 'live';
  throw new Error(`Invalid ${PROVIDERS_ENV_KEY} value "${raw}". Expected "dev" or "live".`);
}
