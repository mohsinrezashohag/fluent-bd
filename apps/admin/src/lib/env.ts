/**
 * Reads the API base URL at call time (never at import) so `next build` succeeds without a backend.
 * Used by both the browser client and the server route handlers (CLAUDE.md §10 — config via env).
 */
export function apiBaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!url) {
    throw new Error(
      'NEXT_PUBLIC_API_BASE_URL is not set — copy apps/admin/.env.example to .env.local.',
    );
  }
  // Dev convenience: when the app is opened over a LAN IP (e.g. testing on a phone) but the API base
  // still points at localhost, the browser's "localhost" is the wrong machine. Rewrite the API host to
  // the page's host so it reaches the same dev box. Only loopback bases are rewritten — a real
  // production host is never touched. Server-side (BFF) calls keep the configured host (no `window`).
  if (typeof window !== 'undefined') {
    try {
      const api = new URL(url);
      const loopback = api.hostname === 'localhost' || api.hostname === '127.0.0.1';
      if (loopback && window.location.hostname !== api.hostname) {
        api.hostname = window.location.hostname;
        return api.toString().replace(/\/$/, '');
      }
    } catch {
      // Not a parseable URL — fall through and return the configured value as-is.
    }
  }
  return url;
}
