import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, setAccessToken } from './access-token';
import { apiClient, registerOnSessionExpired } from './api';

/**
 * The shared session model: on a 401 the client refreshes via the BFF and retries the GET with the new
 * bearer WITHOUT bouncing to login; only when the refresh itself fails does it clear the token and fire
 * onSessionExpired. One stable router is installed as the fetch stub (the client is memoised).
 */
type Mode = 'refresh-ok' | 'refresh-fails';
let mode: Mode = 'refresh-ok';
const calls = { meInitial: 0, meRetry: 0, refresh: 0 };
let retryAuthHeader: string | null = null;

function json(obj: unknown, status: number): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const router = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const headers =
    typeof input === 'string' || input instanceof URL ? new Headers(init?.headers) : input.headers;

  if (url.includes('/api/session/refresh')) {
    calls.refresh += 1;
    return mode === 'refresh-fails'
      ? json({ error: 'refresh_failed' }, 401)
      : json({ access: 'new-token' }, 200);
  }
  if (url.endsWith('/me')) {
    if (headers.get('x-web-retry') === '1') {
      calls.meRetry += 1;
      retryAuthHeader = headers.get('Authorization');
      return json({ data: { id: 'u1', roles: ['learner'] } }, 200);
    }
    calls.meInitial += 1;
    return json({ error: { code: 'unauthorized', message: 'expired' } }, 401);
  }
  return json({ error: 'unexpected_url' }, 404);
};

describe('web api client — 401 refresh/retry middleware', () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_API_BASE_URL = 'http://test.local/api/v1';
    vi.stubGlobal('fetch', router);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    mode = 'refresh-ok';
    calls.meInitial = 0;
    calls.meRetry = 0;
    calls.refresh = 0;
    retryAuthHeader = null;
    clearAccessToken();
    registerOnSessionExpired(null);
  });

  it('refreshes on 401 and retries the GET with the new bearer — no bounce to login', async () => {
    setAccessToken('stale-token');
    const onExpired = vi.fn();
    registerOnSessionExpired(onExpired);

    const { data, error, response } = await apiClient().GET('/me');
    const body = data as unknown as { data?: { roles?: string[] } } | undefined;

    expect(response.status).toBe(200);
    expect(error).toBeUndefined();
    expect(body?.data?.roles).toContain('learner');
    expect(calls.refresh).toBe(1);
    expect(calls.meRetry).toBe(1);
    expect(retryAuthHeader).toBe('Bearer new-token');
    expect(getAccessToken()).toBe('new-token');
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('clears the token and fires onSessionExpired when the refresh fails', async () => {
    mode = 'refresh-fails';
    setAccessToken('stale-token');
    const onExpired = vi.fn();
    registerOnSessionExpired(onExpired);

    const { error, response } = await apiClient().GET('/me');

    expect(response.status).toBe(401);
    expect(error).toBeDefined();
    expect(calls.meRetry).toBe(0);
    expect(getAccessToken()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
  });
});
