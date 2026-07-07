import { createApiClient, type FluentbdApiClient } from '@fluentbd/shared/client';
import { clearAccessToken, getAccessToken, setAccessToken } from './access-token';
import { apiBaseUrl } from './env';

let client: FluentbdApiClient | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let onSessionExpired: (() => void) | null = null;

/** The AuthProvider registers a handler so a mid-session token failure routes the user to login. */
export function registerOnSessionExpired(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

async function doRefresh(): Promise<string | null> {
  try {
    // The admin BFF mints a new access token from the httpOnly refresh cookie (and rotates it).
    const res = await fetch('/api/session/refresh', { method: 'POST' });
    if (res.ok) {
      const body = (await res.json()) as { access?: string };
      if (body.access) {
        setAccessToken(body.access);
        return body.access;
      }
    }
  } catch {
    // fall through to failure handling
  }
  clearAccessToken();
  onSessionExpired?.();
  return null;
}

/** Single-flight refresh: concurrent 401s share one refresh round-trip. */
export function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

function build(): FluentbdApiClient {
  const instance = createApiClient({ baseUrl: apiBaseUrl() });
  instance.use({
    // Bearer-token injection: attach the in-memory access token to every non-auth request.
    onRequest({ request, schemaPath }) {
      if (schemaPath.startsWith('/auth')) return undefined;
      const token = getAccessToken();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
    // Transparent refresh: on 401, refresh once and retry idempotent (GET/DELETE) requests.
    async onResponse({ request, response, schemaPath }) {
      if (response.status !== 401 || schemaPath.startsWith('/auth')) return undefined;
      if (request.headers.get('x-admin-retry') === '1') return undefined;

      const token = await refreshAccessToken();
      if (!token) return undefined; // session expired — onSessionExpired already fired

      if (request.method === 'GET' || request.method === 'DELETE') {
        const retry = new Request(request.url, {
          method: request.method,
          headers: new Headers(request.headers),
          credentials: request.credentials,
        });
        retry.headers.set('Authorization', `Bearer ${token}`);
        retry.headers.set('x-admin-retry', '1');
        return fetch(retry);
      }
      return undefined; // non-idempotent: caller retries with the now-refreshed token
    },
  });
  return instance;
}

/** The browser API client (memoised), wired to the env base URL with bearer + refresh middleware. */
export function apiClient(): FluentbdApiClient {
  if (!client) client = build();
  return client;
}
