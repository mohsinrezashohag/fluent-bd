# Database schema

Drizzle schema, organized **one module per bounded context** (CLAUDE.md §4/§7). All modules are
empty today — tables land in later vertical slices.

## Conventions (CLAUDE.md §8)

- **UUID** primary keys; every table spreads `auditColumns` from [`_shared/columns.ts`](./_shared/columns.ts)
  so it carries `id`, `created_at`, `updated_at`, `deleted_at` (soft delete) and `metadata JSONB`.
- Money is **integer minor units + currency code** — never floats (CLAUDE.md §6).
- Content rows carry a `language_id`; money rows carry `currency` + `market_id` — never hardcode
  English or BDT (CLAUDE.md §8).
- **No cross-context foreign keys.** A context references another only via its public service or a
  domain event/outbox (CLAUDE.md §7). Keep each context's tables in its own module here.

## Workflow

1. Add/modify tables in the relevant context module and export them.
2. They are re-exported by [`index.ts`](./index.ts), which both the runtime client and drizzle-kit read.
3. `pnpm db:generate` writes a new SQL migration to `/db/migrations` (append-only — never edit a
   shipped migration; add a new one).
4. `pnpm db:migrate` applies migrations.
