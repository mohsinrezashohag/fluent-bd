# CLAUDE.md — FluentBD

Persistent project rules for Claude Code. Loaded at the start of every session.
**If a prompt conflicts with this file, follow this file and say so.** This file is guidance, not a hard gate; rules that must never be violated are also backed by PreToolUse hooks (see *Enforcement*).

---

## 1. Project

FluentBD — a mobile-first **English-conversation practice platform for Bangladesh** (IELTS-focused, on-demand tutor matching). **Three clients, one API:** Flutter mobile app, Next.js web app, Next.js back-office/ERP dashboard. Designed multi-market and multi-language from day one. Local payments: bKash / Nagad / Rocket.

Authoritative specs live in `/docs` — read them before designing anything non-trivial:
@docs/FluentBD_Technical_Design.md
@docs/FluentBD_SRS.md
(ERD: `docs/FluentBD_ERD.mermaid` · Data flow: `docs/FluentBD_Data_Flow.mermaid` · Architecture: `docs/FluentBD_System_Architecture.mermaid`)

---

## 2. Current phase — PILOT (Stage 1): HUMAN TUTORS ONLY

- **DO NOT build AI features.** The AI tier (STT/LLM/TTS, `sessions.type = ai`, `/ai/*` endpoints, the AI plane, AI feedback / IELTS band scoring) is **Stage 2**. Keep the schema/enum slots that already exist, but do not implement the behaviour. If a prompt seems to ask for AI work, stop and confirm scope.
- Launch scope: the **core loop only** — auth → tutor vetting → discovery/presence → live lesson → charge → tutor payout → minimal back-office. Plus ratings and a basic progress view.
- Launch track: **IELTS speaking + General**. Single market: **Bangladesh (BDT)**.

---

## 3. Tech stack (do not introduce alternatives without approval)

- **Monorepo:** pnpm + Turborepo.
- **Backend API:** NestJS (TypeScript, strict). One versioned API `/api/v1` for all clients.
- **Database:** PostgreSQL. **Cache / presence / queue:** Redis. **Background jobs:** BullMQ.
- **Mobile:** Flutter. **Web + Admin:** React / Next.js sharing one component library.
- **Realtime:** LiveKit (managed to start). **Collection:** SSLCommerz / aamarPay. **Disbursement (tutor payouts):** bKash Disbursement / bank — **separate capability from collection.** **Storage/CDN:** Cloudflare R2. **SMS/OTP:** provider behind an adapter.

---

## 4. Repo layout (intended) & module structure

```
/apps/api          NestJS (modular monolith)
/apps/mobile       Flutter
/apps/web          Next.js (learner + tutor)
/apps/admin        Next.js (back-office / ERP, RBAC)
/packages/shared   shared types + generated OpenAPI client
/packages/ui       shared design system
/db                migrations
/docs              specs (read-only reference)
```

The API is a **modular monolith** — one module per bounded context: `identity`, `catalogue`, `curriculum`, `matching`, `sessions`, `payments`, `payouts`, `engagement`, `b2b`, `platform`, `reporting`.

---

## 5. Commands (keep current as the repo evolves)

```
pnpm install                      # install
pnpm --filter api dev             # run API
pnpm --filter api test            # API tests
pnpm lint && pnpm format          # run before every commit
pnpm db:generate                  # generate a new SQL migration from schema changes (Drizzle)
pnpm db:migrate                   # apply migrations
pnpm db:push                      # push schema directly to the DB (dev only, no migration file)
```

> DB tooling is **Drizzle ORM + drizzle-kit**. Schema lives per bounded context in
> `apps/api/src/database/schema/`; generated SQL migrations are written to `/db/migrations`
> (append-only — never edit a shipped migration; add a new one, per §8).

---

## 6. NON-NEGOTIABLE — Money rules (highest priority)

1. The **double-entry ledger is the source of truth.** NEVER mutate a wallet/account balance directly. Every money movement is balanced ledger entries under one `txn_group_id` summing to zero; wallet balance is a derived/cached projection.
2. Every money-moving operation is **idempotent** via an `Idempotency-Key`. Never charge or credit twice for one logical event.
3. Money is stored as **integer minor units + a currency code**. NEVER use floats for money.
4. **Collection ≠ disbursement.** Paying tutors *out* goes through the `DisbursementProvider`, NEVER the collection gateway.
5. **No card / PAN data on our servers** — aggregator hosted/redirect flow only.
6. Tutor earnings are a **subledger of `tutor_payable`**. A payout run atomically links earnings (`payout_id`), debits the ledger, and sends via the disbursement rail. Reconcile by balance.
7. Webhooks must be **signature-verified and replay-protected** before crediting anything.
8. **Charging order** at lesson start: consume a valid `entitlement` first; else debit the money wallet.

> Touching `payments`, `payouts`, or `ledger`? Write the tests first, and never weaken these rules to simplify code.

---

## 7. Architecture rules

1. **Respect bounded-context boundaries.** A module may use another context ONLY via its public service interface or a domain event (outbox). **NEVER query another context's tables directly; never cross-join across contexts.**
2. State other contexts care about emits an **`outbox_event`**; don't call across contexts synchronously for side effects.
3. **One versioned API `/api/v1`, additive only.** Never remove, rename, or repurpose a field/endpoint within a version. Breaking change → `/v2` + deprecation window.
4. External vendors (payment, disbursement, SMS, media; AI later) sit behind **provider-adapter interfaces** selected per market via `market_provider_config`. NEVER call a vendor SDK directly from domain code.
5. One backend serves all three clients. Admin uses the **same endpoints with elevated RBAC scopes** — never a private back-door, never skipping the ledger.

---

## 8. Data model conventions

- **UUID** primary keys (no auto-increment).
- Every table carries `created_at`, `updated_at`, `deleted_at` (soft delete), and `metadata JSONB DEFAULT '{}'`.
- **Never hardcode English or BDT.** Content rows carry `language_id`; money rows carry `currency` + `market_id`. Catalogue data (tracks, products, markets, languages, payment methods) is **data, not code** — add via rows/migrations.
- Migrations are **append-only and reversible.** Never edit a shipped migration — add a new one. No destructive migration in any shared/prod environment without explicit human approval.

---

## 9. API conventions

- Auth: Bearer JWT + refresh tokens; RBAC scopes enforced server-side.
- Pagination: **cursor-based**. Filtering `?filter[x]=`. Localization via `Accept-Language`.
- Standard success envelope `{ data, meta }`; standard error `{ error: { code, message, details } }`.
- The OpenAPI spec is the contract. The typed client in `/packages/shared` is **generated** from it — clients must NOT hand-roll API types. Update the spec in the same change as the endpoint.

---

## 10. Coding standards

- TypeScript **strict**; no `any` without justification. Controllers thin; business logic in services; validate all input via DTOs.
- **Tests are required** for all money/ledger/payout/payment code, auth, and every bounded-context public interface. Do NOT mark such a task done with failing or zero tests.
- **No secrets in code or commits** — use env / secret manager. Encrypt PII and KYC at rest. Write an `audit_log` entry for every privileged/admin action.
- Prefer small, reviewable changes. Don't add dependencies casually — justify each new one.

---

## 11. Claude Code workflow rules

1. **Plan before coding** anything non-trivial: outline the change, the files, and the tests, and confirm before large edits.
2. **Never invent vendor APIs.** If unsure of a provider's request/response/signature format (SSLCommerz, bKash, LiveKit, SMS, etc.), check their official docs first — never guess money-integration details.
3. Work in **small vertical slices**, scoped to one bounded context where possible.
4. **Ask before destructive operations**: dropping tables/columns, deleting data, force-push, editing a shipped migration, rotating keys.
5. **Do not implement Stage-2 / AI features** even if a prompt appears to request them — confirm scope first.
6. When conventions change, update this file and the OpenAPI/docs in the same change.
7. **Keep §14 current.** After adding a feature or making any notable change, update the §14 progress log in the **same** change — so the next session starts with accurate context and we can move forward without re-discovery. This is part of "done" (§13).

---

## 12. Hard NOs

- No AI / Stage-2 features in the pilot.
- No direct balance mutation; no floats for money; no card data on our servers.
- No cross-context DB access; no synchronous cross-context side effects.
- No hardcoded English or BDT; no breaking API changes within `/v1`.
- No secrets committed; no destructive DB ops without human approval.

---

## 13. Definition of done

Code + tests pass (money/auth paths covered), lint/format clean, input validated, errors use the standard format, no secrets, migration reversible, OpenAPI/docs updated, **the §14 progress log reflects the change**, and the change respects bounded-context boundaries.

---

## Enforcement

CLAUDE.md is context, not a hard gate. Back the most critical rules with **PreToolUse hooks**, at minimum:
- Block any commit/diff containing secrets.
- Block edits to already-shipped migration files.
- Block destructive SQL (`DROP`, `TRUNCATE`, non-additive `ALTER`) outside an approved path.

---

## 14. Current state — progress log (living notes; keep updated)

*Snapshot as of 2026-07 — what actually exists, so a new session starts with context. This is status, not new rules; §1–§13 still govern. Verify a named file/flag still exists before relying on it.*

**Backend (`apps/api`) — built.** All bounded contexts implemented (identity/auth, catalogue, curriculum, matching, sessions, payments+ledger, payouts, engagement, b2b, platform, reporting/moderation), double-entry `LedgerPostingService`, admin endpoints. OpenAPI spec generated; typed client generated into `packages/shared` (`@fluentbd/shared/client`). Health at `/health`; business API under `/api/v1`. Dev SMS/OTP prints codes to the API console.

**Frontends — built.** `apps/web` = learner **and** tutor experience (dev `:3001`, tutor side via the **Teach** link); `apps/admin` = staff back-office (dev `:3002`). Both: Next.js 16 App Router + React 19 + Turbopack, plain CSS with custom properties. **Fail-closed auth gates** `RequireLearner`/`RequireTutor` (web) and `RequireStaff` (admin) render a **no-flash** loader (`<div className="center"><p className="muted">Checking your session…</p></div>`) — never a flash of authed content. Auth is Bearer JWT + a same-origin **BFF** for the refresh cookie (`/api/session/*` routes). Clients use the typed `@fluentbd/shared/client` only.

**Design system — applied to web + admin.** `packages/shared/ui/tokens.css` (light **"forest"** theme: primary `#0E4A37` on `#F1F4F2`, lime/citron accents) + `docs/FluentBD-handoff.md` (styling reference). Fonts **Sora / Hanken Grotesk / JetBrains Mono** self-hosted via `next/font` (`apps/*/src/app/fonts.ts`, only the listed weights, `display:swap`; token families point at the loaded vars). Responsive: web keeps mobile **bottom tabs** and adds a desktop **top-nav** in `AppShell`/`TutorShell`; admin is a **sidebar dashboard** that collapses to a top strip on mobile. Every screen consumes the same flat class set defined in each app's `globals.css`; `StatusBadge`/`DataState` restyled via CSS (no code change).

**Tailwind v4 + shadcn/ui — `apps/web` ONLY (admin comes later).** Config: `apps/web/{postcss.config.mjs, components.json}`, `apps/web/src/lib/utils.ts` (`cn`). Primitives in `apps/web/src/components/ui/`: **button, input, select, dialog, dropdown-menu, badge, card, tabs**. Throwaway proof page `apps/web/src/app/ui-demo/` (deletable). **Gotcha (do not break):** FluentBD tokens use the same `--color-*` / `--radius-*` / `--font-*` names as Tailwind v4's theme namespaces — the mapping in `globals.css` uses **`@theme inline`** so Tailwind does NOT re-emit those `:root` vars (unlayered tokens.css wins over `@layer theme`); a stray `*/` in a comment there once silently dropped the whole `@theme` block. shadcn semantic vars (`--primary`, `--background`, …) bridge to the tokens; result is the **forest palette, never default slate**.

**Component migration (web).** `apps/web/src/components/Modal.tsx` now wraps the shadcn **Dialog** (focus trap / Escape / ARIA) but keeps the exact `{ title, onClose, children }` API — call sites unchanged. Native `<select>`s were **kept** (native mobile picker is better for the target audience). No real content-tabs or dropdown-menus exist in web yet.

**Motion — GSAP + `@gsap/react` in `apps/web`.** Helpers: `apps/web/src/lib/motion.ts` (`prefersReducedMotion`, `useListEntrance`) and `apps/web/src/components/CountUpMoney.tsx`. Purposeful only: wallet balance **count-up**, practice **list entrance** (once), lesson **join** transition. All gate on `prefers-reduced-motion`.

**Demo data.** `pnpm db:seed:demo` (idempotent, `metadata.demo=true`) + `docs/DEMO_GUIDE.md`. Real phone-OTP login; demo phones `+88017111100XX` (staff `…001`); OTP prints to the API console.

**Dev networking / LAN.** The apps support access over a LAN IP (e.g. testing on a phone): the browser API base follows the page host for loopback bases (`apps/*/src/lib/env.ts`), and the API CORS additionally allows private-LAN origins **in dev** (`PROVIDERS!=live`) in `apps/api/src/main.ts`. `apps/admin/next.config.mjs` sets `allowedDevOrigins`.

**Verification gate for any front-end change (must stay green):** `pnpm --filter <app> typecheck && lint && test && build`, `pnpm format:check`, and the **SSR no-flash** check (prerendered gated `*.html` in `.next/server/app/` contains "Checking your session…" and no authed content). Note: **CSS is not in the prettier/eslint globs** (`ts,tsx,js,mjs,cjs,json,md,yml,yaml`), so `globals.css` edits aren't gate-checked — keep them tidy manually.

**Deploy / repo hygiene.** Root `.gitignore` (monorepo-wide) excludes `node_modules/`, build output (`dist/ .next/ out/ *.tsbuildinfo`), caches (`.turbo/ .cache/ .eslintcache`), `coverage/`, **all** `.env`/`.env.*` except `.env.example` (secrets — `apps/api/.env` + `*.env.local`), and `apps/api/storage/` (local KYC/tutor PII). **Committed and required to build:** `pnpm-lock.yaml`, `turbo.json`, `pnpm-workspace.yaml`, `db/migrations/`, `openapi/openapi.json`, every `.env.example`, `apps/*/next-env.d.ts`, `.github/`. Deploy flow: `pnpm install` → `pnpm build` (Turbo builds `@fluentbd/shared` first; `dist/` + the generated typed client are regenerated, not committed). On the host, copy each app's `.env.example` → `.env` / `.env.local` and fill real values. **Gotchas (cost a red CI once):** `.gitignore` anchors the runtime-storage ignore as `/apps/api/storage/` — a bare `storage/` ALSO hides the source dir `apps/api/src/providers/storage/`, so CI `nest build` fails with TS2307. And the API Jest config is pinned to **`maxWorkers: 2`** (both `apps/api/package.json` and `test/jest-e2e.json`) — without it, high-core machines/runners boot one pglite (in-memory Postgres) instance per parallel suite and intermittently fail (`PGlite.create invariant` / `test environment torn down`). And the OpenAPI generator (`apps/api/src/openapi/generate-openapi.ts`) sorts **arrays** too (not just object keys) in `canonicalise()` — NestJS/Swagger emits arrays in module-discovery order, which differs Windows vs Linux CI, so without array sorting `openapi:check` + the generated-client-sync check fail cross-platform even when the spec is correct. It also LF-normalises string values **and** the `--check` comparison, prints the drifting lines on a mismatch (so a red CI shows *what* differs), and `.gitattributes` pins `openapi/openapi.json` + `packages/shared/src/generated/**` to LF so a `core.autocrlf=true` Windows checkout can't drift them.

**Meaningful source dirs** (ignore generated `.next/`, `dist/`, `.turbo/`, `node_modules/`): `apps/api/src` (+ `apps/api/test`), `apps/web/src/{app,components,components/ui,lib}`, `apps/admin/src/{app,components,lib}`, `packages/shared/{src,ui}` (+ generated client in `dist/generated`), `db/migrations`, `docs/`, `openapi/`.
