/**
 * The refresh token is stored ONLY in this httpOnly, Secure (prod), SameSite cookie — never readable by
 * JS, never in localStorage (CLAUDE.md §10). It is set/rotated/cleared exclusively by the server route
 * handlers under /api/session. The access token, by contrast, lives in memory (see access-token.ts).
 * A distinct name from the admin app's cookie so the two can run side-by-side on the same host.
 */
export const REFRESH_COOKIE = 'fbd_web_refresh';

/** ~30 days; the API enforces actual refresh-token validity, this is just the cookie lifetime. */
const DEFAULT_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export function refreshCookieOptions(maxAge: number = DEFAULT_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  };
}

export function clearedRefreshCookieOptions() {
  return { ...refreshCookieOptions(0), maxAge: 0 };
}
