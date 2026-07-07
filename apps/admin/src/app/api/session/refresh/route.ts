import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  REFRESH_COOKIE,
  clearedRefreshCookieOptions,
  refreshCookieOptions,
} from '@/lib/session-cookie';
import { serverApiClient } from '@/lib/server-api';

/**
 * Mints a new access token from the httpOnly refresh cookie (refresh-before-render + on-401). Calls the
 * API /auth/refresh server-side, ROTATES the refresh cookie, and returns only the access token to the
 * browser (kept in memory). On failure, clears the cookie and 401s — the gate then routes to login.
 */
export async function POST(): Promise<NextResponse> {
  const store = await cookies();
  const refresh = store.get(REFRESH_COOKIE)?.value;
  if (!refresh) {
    return NextResponse.json({ error: 'no_session' }, { status: 401 });
  }

  const { data, error } = await serverApiClient().POST('/auth/refresh', { body: { refresh } });
  if (error || !data) {
    store.set(REFRESH_COOKIE, '', clearedRefreshCookieOptions());
    return NextResponse.json({ error: 'refresh_failed' }, { status: 401 });
  }

  store.set(REFRESH_COOKIE, data.data.refresh, refreshCookieOptions());
  return NextResponse.json({ access: data.data.access });
}
