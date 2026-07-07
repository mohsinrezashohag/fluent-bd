import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { REFRESH_COOKIE, clearedRefreshCookieOptions } from '@/lib/session-cookie';

/** Clears the httpOnly refresh cookie (the in-memory access token is cleared client-side). */
export async function POST(): Promise<NextResponse> {
  const store = await cookies();
  store.set(REFRESH_COOKIE, '', clearedRefreshCookieOptions());
  return NextResponse.json({ ok: true });
}
