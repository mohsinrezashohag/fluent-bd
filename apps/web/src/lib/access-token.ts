/**
 * The learner access token lives in MEMORY ONLY (never localStorage/cookie) — a per-tab module
 * singleton. It is lost on reload and re-obtained via the httpOnly refresh cookie (refresh-before-render).
 * This minimises the XSS window for the short-lived access token (CLAUDE.md §10).
 */
let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function clearAccessToken(): void {
  accessToken = null;
}
