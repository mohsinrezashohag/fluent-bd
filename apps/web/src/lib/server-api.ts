import { createApiClient, type FluentbdApiClient } from '@fluentbd/shared/client';
import { apiBaseUrl } from './env';

/**
 * A bare API client for the server-side route handlers (no bearer/refresh middleware) — used by the
 * /api/session BFF to call the FluentBD auth endpoints server-to-server (CLAUDE.md §9 — typed client).
 */
export function serverApiClient(): FluentbdApiClient {
  return createApiClient({ baseUrl: apiBaseUrl() });
}
