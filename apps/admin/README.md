# @fluentbd/admin — back-office

Next.js (App Router, TS) staff back-office. Consumes the generated API client from
`@fluentbd/shared/client` — **no hand-rolled API types** (CLAUDE.md §9).

## What's here (this slice)

- **Staff phone-OTP login** (`/login`) via the API auth endpoints (`/auth/otp/request`, `/auth/otp/verify`).
- **Session handling**: refresh token in an **httpOnly, Secure, SameSite cookie** (set/rotated by the
  `/api/session*` route handlers); access token in **memory only**; **refresh-before-render** on load.
  The browser client injects `Authorization: Bearer <access>` and refreshes on 401 (`src/lib/api.ts`).
- **Fail-closed RBAC gate** (`RequireStaff`): the dashboard renders only after `GET /me` confirms a
  `staff` session — never a flash of admin content for a missing/expired/non-staff token (§10).
- A single placeholder **`/dashboard`** behind the guard. No vetting/finance screens yet.

## First-time setup

The Next/React/vitest dependencies are not declared in `package.json` yet (they couldn't be fetched in the
scaffolding environment — large-package registry timeouts). Install them once:

```bash
pnpm --filter @fluentbd/admin add next@16 react@19 react-dom@19 @fluentbd/shared@workspace:*
pnpm --filter @fluentbd/admin add -D typescript @types/node @types/react @types/react-dom vitest
```

That writes the deps + lockfile entries. Then build/typecheck/test/run as usual.

## Run locally

```bash
cp .env.example .env.local            # set NEXT_PUBLIC_API_BASE_URL (default http://localhost:3000/api/v1)
pnpm --filter api dev                 # the FluentBD API (separate terminal)
pnpm --filter @fluentbd/admin dev     # the admin app → http://localhost:3000 (or next's chosen port)
```

Sign in with a **staff** phone number; the API's dev console SMS provider prints the OTP. A non-staff
account is rejected at login. Hard-reload keeps the session (refresh-before-render); "Log out" clears it.

## Scripts

`dev` · `build` · `start` · `lint` · `typecheck` · `test` (vitest — pure auth/RBAC logic).

## Security notes / debt

- The refresh token is httpOnly-cookie-stored, but it transits browser JS **once** (the API returns
  tokens in the response body) before being stashed. Hardening = the API setting `Set-Cookie` on the auth
  endpoints (a future API change).
