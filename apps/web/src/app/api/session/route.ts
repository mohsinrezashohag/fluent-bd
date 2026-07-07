import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { REFRESH_COOKIE, refreshCookieOptions } from '@/lib/session-cookie';

/** Stash the refresh token in the httpOnly cookie after a successful learner login (CLAUDE.md §10). */
export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as { refresh?: string } | null;
  if (!body?.refresh) {
    return NextResponse.json({ error: 'refresh_required' }, { status: 400 });
  }
  const store = await cookies();
  store.set(REFRESH_COOKIE, body.refresh, refreshCookieOptions());
  return NextResponse.json({ ok: true });
}
