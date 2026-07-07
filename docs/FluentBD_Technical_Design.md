# FluentBD — Technical Design Document
### System Design · Data Model · API Specification
**Companion to:** FluentBD SRS v1.1
**Version:** 1.1 (money-flow remediation)
**Design principle (overarching):** *Build for change.* Every schema, service boundary, and endpoint is designed so new features, new tracks, new languages, and new markets are **added as data or additive API**, not as rewrites.

> **Phasing note (Stage 2 = AI):** The pilot (Stage 1) launches with **human tutors only**. The **AI tier** — STT/LLM/TTS, sessions of `type = ai`, the `/ai/*` endpoints, and the AI plane — is a **Stage 2** addition. It is included in the schema and API now so that turning it on later is a switch-on, not a rebuild. Items below tagged **(Stage 2)** are deferred accordingly.

---

## 0. The Eight Extensibility Rules (read first)

These rules apply everywhere in this document. If a future change violates one, stop and redesign.

1. **Data, not code, defines the catalogue.** Tracks, goals, accents, levels, languages, markets, price plans, payment methods, and lesson *types* live in tables — adding "French", "Spain", or a "Public-speaking" track is an INSERT, not a deploy.
2. **Nothing is hard-coded to English or to Bangladesh.** Every content row carries a `language_id`; every money row carries a `currency` + `market_id`. The schema is multilingual and multi-currency on day one even though we launch with one of each.
3. **UUID keys everywhere.** No auto-increment integers — enables merging environments, sharding, offline-generated IDs, and safe data export later.
4. **A `metadata` JSONB column on every core entity.** New, non-relational attributes attach without a migration; promote to real columns only when you need to query/index them.
5. **Polymorphic references for money and moderation.** A ledger entry or a report points at *any* source via `(ref_type, ref_id)`, so future revenue sources or flaggable objects need no new tables.
6. **Provider adapters, never direct vendor calls.** Payments, AI (STT/LLM/TTS), SMS, and media all sit behind an internal interface. Swapping or adding a vendor (or a per-market vendor) is a config change.
7. **Additive, versioned API.** `/api/v1`; we only *add* fields/endpoints within a version, never remove or repurpose. Breaking changes get `/v2` with a deprecation window.
8. **Event outbox from the start.** Every state change can emit a domain event. Even if we consume few today, this is the seam along which the modular monolith later splits into services and external integrations subscribe.

---

## 1. System Design

### 1.1 Architectural style: modular monolith → services
Launch as a **modular monolith** with hard internal **bounded-context** boundaries, deployed as one (or few) units. This gives a small team speed now and a clean split into independent services later — because the boundaries already exist in code and the event outbox already decouples them.

> Rule of thumb: a context may call another context **only** through its public interface or via an event — never by reaching into its tables. Enforce this in code review; it's what makes the later split cheap.

### 1.2 Bounded contexts (the seams)
| Context | Owns | Splits out when… |
|---|---|---|
| **Identity** | users, roles, auth, KYC | rarely — keep central |
| **Catalogue** | languages, markets, tracks, goals, levels, accents, products/pricing | almost never (read-heavy, cache it) |
| **Curriculum** | lessons, content versions, certificates | content team scales |
| **Matching** | tutor profiles, availability, presence, favourites, bookings | presence/search load grows |
| **Sessions** | live + AI + group sessions, participants, recordings | media/recording volume grows |
| **AI** | STT/LLM/TTS orchestration, feedback, scoring, exercises | AI cost/scale demands isolation |
| **Wallet & Payments** | wallets, ledger, transactions, purchases, products | highest-criticality; isolate early if needed |
| **Payouts** | tutor earnings, payout runs | payout volume grows |
| **Engagement** | notifications, referrals, gamification, streaks | marketing automation grows |
| **B2B** | organizations, members, seats, org reporting | enterprise demand grows |
| **Reporting/BI** | read models, KPIs, exports | analytics load grows (move to warehouse) |
| **Platform/Admin** | RBAC, audit log, feature flags, moderation | — |

### 1.3 Runtime planes
- **API plane** — stateless services behind the API gateway; horizontally autoscaled.
- **Realtime/media plane** — WebRTC signalling + SFU + recording; scales independently, region-pinned.
- **AI plane** — STT/LLM/TTS + scoring; async where possible; per-session cost budget enforced here.
- **Async plane** — queue + workers consuming the **outbox** (feedback generation, payouts, notifications, recording post-processing, reconciliation).
- **Data plane** — PostgreSQL (transactional truth incl. ledger), Redis (cache, presence, queues), object storage (recordings, KYC, content), CDN, plus an analytics store later.

### 1.4 Provider abstraction layer (vendor independence)
Each external capability has an internal interface with one or more adapters, **selectable per market**:

```
PaymentProvider     ← SSLCommerz | aamarPay | ShurjoPay | (Stripe for intl.)   [collection]
DisbursementProvider← bKash Disbursement | Nagad payout | bank transfer         [paying tutors out]
SttProvider         ← VendorA | VendorB                                          (Stage 2)
LlmProvider         ← VendorA | VendorB                                          (Stage 2)
TtsProvider         ← VendorA | VendorB                                          (Stage 2)
SmsProvider         ← LocalBD | intl. provider
MediaProvider       ← LiveKit | mediasoup | managed SFU
```

A `market_provider_config` row maps `(market_id, capability) → adapter`, where `capability ∈ {payment, disbursement, stt, llm, tts, sms, media}`. **Collection and disbursement are separate capabilities** — paying money *out* to bKash/Nagad uses a different API than collecting it, so tutor payouts route through `DisbursementProvider`, not the collection gateway. Entering a new country = add config rows + an adapter if needed; no core changes.

### 1.5 Cross-cutting concerns
- **AuthN/Z:** short-lived JWT access tokens + refresh tokens; RBAC via roles/permissions; every privileged action audit-logged.
- **Idempotency:** all money-moving POSTs require an `Idempotency-Key`; stored and de-duplicated.
- **Feature flags:** gate new features per cohort/market for safe rollout.
- **Observability:** structured logs, metrics, traces; per-session AI + media **cost telemetry** is a first-class metric.
- **i18n/l10n:** all user-facing strings and content keyed by language; locale resolved per user.

---

## 2. Data Model

Conventions for **every** table (the audit/extensibility spine):
`id UUID PK` · `created_at` · `updated_at` · `deleted_at` (soft delete, nullable) · `metadata JSONB` (default `{}`). Money is stored as **integer minor units** (`amount_minor`) plus a `currency` code — never floats.

### 2.1 Catalogue & localization (data-driven extensibility)
These small tables are *why* new tracks/markets/languages are config, not code.

**languages** — `id, code (e.g. en, bn), name, is_active`
**markets** — `id, code (BD, IN…), name, currency, default_language_id, is_active` *(new country = new row)*
**tracks** — `id, code (ielts, job, kids, migrant, general…), name, language_id, description, status` *(new track = new row)*
**goals** — `id, code, label`
**accents** — `id, code, label`
**skill_levels** — `id, code (A1…C2), label, sort_order`
**products** — `id, type (payg|pass|bundle), track_id?, market_id, language_id, minutes?, price_minor, currency, period?, is_active` *(regional pricing = rows per market)*
**payment_methods** — `id, market_id, code (bkash|nagad|rocket|card), provider, is_active`
**market_provider_config** — `id, market_id, capability (payment|stt|llm|tts|sms|media), adapter, config JSONB`

### 2.2 Identity
**users** — `id, phone (unique), email?, display_name, locale, market_id, status (active|suspended|deleted), metadata`
**user_roles** — `user_id FK, role (learner|tutor|parent|staff_*)` *(many-to-many → multi-role users)*
**learner_profiles** — `user_id PK/FK, primary_goal_id?, self_level_id?, target_track_id?, parent_user_id? (kids), metadata`
**tutor_profiles** — `user_id PK/FK, status (pending|verified|suspended), headline, bio, accent_id?, intro_video_url?, verified_band, verified_at?, kids_approved (bool, default false), rating_avg, rating_count, metadata` *(`kids_approved` gates who may take Kids-track sessions — see SRS FR-TRUST-3)*
**tutor_tracks** — `tutor_id FK, track_id FK` *(which tracks a tutor teaches)*
**tutor_verifications** — `id, tutor_id FK, kind (certificate|assessment), evidence_url, ai_band_estimate?, reviewer_user_id?, decision (pending|approved|rejected), decided_at?, notes`
**kyc_records** — `id, user_id FK, doc_type, doc_ref (encrypted/pointer), status, reviewed_by?, reviewed_at?`

### 2.3 Curriculum
**lessons** — `id, track_id FK, language_id FK, sequence, title, body_ref (CMS/object key), prerequisites JSONB, level_id?, offline_pkg_url?, version, status (draft|published|archived)` *(content versioned; multilingual via language_id)*
**certificates** — `id, user_id FK, track_id FK, level_id?, issued_at, share_token (unique), metadata`

### 2.4 Matching
**tutor_availability** — `id, tutor_id FK, kind (online_now|slot), starts_at?, ends_at?`
**presence** — *(hot data in Redis; durable mirror)* `tutor_id, is_online, last_seen_at`
**favourites** — `learner_user_id FK, tutor_user_id FK` *(composite unique)*
**bookings** — `id, learner_user_id FK, tutor_user_id FK, scheduled_start, duration_min, status (booked|cancelled|completed|no_show), metadata`

### 2.5 Sessions (one model for human / AI / group — extensible by `type`)
**sessions** — `id, type (human_1on1|group|ai), track_id?, learner_user_id?, tutor_user_id? (null for AI), started_at?, ended_at?, duration_sec, mode (video|audio), recording_url?, status (active|completed|failed|cancelled), metadata` *(`type=ai` is **Stage 2**; the column exists now so no migration is needed to enable it)*
**session_participants** — `id, session_id FK, user_id FK, role (learner|tutor|host)` *(supports group / future multi-party)*
**session_feedback** — `id, session_id FK, predicted_band?, criteria JSONB (grammar/vocab/fluency/pron…), summary, language_id, created_at`
**session_exercises** — `id, session_id FK, learner_user_id FK, kind, payload JSONB, status (assigned|done|skipped)`
**reviews** — `id, session_id FK, rater_user_id FK, ratee_user_id FK, score (1–5), text?, created_at`

### 2.6 Trust & safety
**reports** — `id, reporter_user_id FK, target_type (session|user|review…), target_id, reason, status (open|actioned|dismissed), handled_by?, handled_at?` *(polymorphic target → flag anything future)*

### 2.7 Wallet, payments, products & billing (double-entry, multi-currency)
**Two distinct balances — resolved.** A learner has (a) a **money wallet** holding currency credit from PAYG top-ups, and (b) **entitlements** — non-money grants from buying a pass or pack (e.g. a 10-lesson pack or a 30-day unlimited pass). **Charging order at lesson start: consume a valid entitlement first; if none applies, debit the money wallet.** This removes the earlier ambiguity between "minutes" and "taka credit".

**wallets** — `id, owner_user_id FK, currency, balance_cached_minor (denormalised cache; truth = ledger)`
**entitlements** — `id, owner_user_id FK, kind (lesson_pack|pass|bundle|seat), source_purchase_id? FK, source_org_subscription_id? FK, remaining_units? (packs), expires_at? (passes/seats), status (active|consumed|expired), metadata` *(non-money grants; a B2B seat is just an entitlement issued to a member)*
**ledger_accounts** — `id, code (user_wallet|platform_revenue|tutor_payable|gateway_clearing|tax_payable|promo…), kind`
**ledger_entries** — `id, txn_group_id, account_id FK, wallet_id? FK, direction (debit|credit), amount_minor, currency, entry_type (topup|lesson_spend|refund|bonus|payout|fee|tax…), ref_type, ref_id, idempotency_key?, created_at` *(double-entry: entries within a `txn_group_id` must sum to zero; polymorphic `ref_*` for any future money source)*
**payment_transactions** — `id, payer_type (user|organization), payer_id, provider, aggregator_ref, method_id FK?, amount_minor, currency, status (initiated|paid|failed|expired), invoice_id? FK, webhook_verified_at?, idempotency_key`
**purchases** — `id, payer_type (user|organization), payer_id, product_id FK, payment_transaction_id? FK, quantity, grants_entitlement_id? FK, status, metadata`
**products** — *(see §2.1; carries `price_minor`, `currency`, `market_id`, and `tax_rate?` for invoiced markets)*

**Invoicing & receipts (B2C receipts, B2B invoices)**
**invoices** — `id, payer_type (user|organization), payer_id, number (unique, per-market sequence), currency, subtotal_minor, tax_minor, total_minor, status (draft|issued|paid|void), issued_at?, due_at?, paid_at?, pdf_ref?, metadata`
**invoice_line_items** — `id, invoice_id FK, description, quantity, unit_price_minor, amount_minor, tax_rate`

> A consumer top-up generates a lightweight **receipt** (an `invoice` with `status=paid`, no due date); a B2B seat purchase generates a true **invoice** that may be paid by gateway or bank transfer and is settled via a `payment_transaction` referencing the invoice.

### 2.8 Payouts (tutor earnings → settlement)
**tutor_earnings** — `id, tutor_user_id FK, session_id? FK, minutes, rate_minor, gross_minor, fee_minor, net_minor, currency, status (accrued|paid|held), payout_id? FK` *(subledger of the `tutor_payable` ledger account; **`payout_id` links each earning to the payout that settles it** — answering "which lessons does this payout cover?" and preventing double payment)*
**payout_runs** — `id, scheduled_for, status (pending|processing|done|failed), totals JSONB`
**payouts** — `id, run_id FK, tutor_user_id FK, amount_minor, currency, method, disbursement_provider, provider_ref?, status (pending|sent|failed), kyc_record_id? FK, processed_at?` *(paid via `DisbursementProvider`, not the collection gateway)*

> **Subledger ↔ GL rule (resolved):** booking a `tutor_earning` posts a balanced ledger pair under one `txn_group_id` (credit `tutor_payable`, the offset coming from the lesson's `lesson_spend`/`platform_revenue` split). A **payout run** atomically selects `status='accrued'` earnings for a tutor, sets their `payout_id` and `status='paid'`, creates the `payout`, and debits `tutor_payable`. `tutor_earnings` is the subledger; the ledger is the GL; the two reconcile by `tutor_payable` balance = sum of unpaid net earnings.

### 2.9 B2B
**organizations** — `id, name, market_id FK, status, billing JSONB, metadata`
**org_members** — `id, org_id FK, user_id FK, role (admin|learner)`
**org_subscriptions** — `id, org_id FK, seats, plan, period_start, period_end, status, invoice_id? FK` *(buying seats issues an `invoice`; once paid, each active seat is an `entitlement` of `kind=seat` granted to a member, which the lesson-charging path consumes like any other entitlement)*

> **B2B billing flow (resolved, end-to-end):** org admin buys N seats → system creates an `org_subscription` + an `invoice` (payer_type=organization) → org pays the invoice by gateway or bank transfer → `payment_transaction` (referencing the invoice) marks it paid → N `entitlements` of `kind=seat` are issued to members → members' lessons consume seat entitlements. The org never needs a money wallet; it pays per invoice.

### 2.10 Platform / ops / engagement
**roles** / **permissions** / **role_permissions** — RBAC for staff (data-driven, extensible)
**audit_logs** — `id, actor_user_id?, action, target_type, target_id, before JSONB, after JSONB, ip?, created_at`
**outbox_events** — `id, aggregate_type, aggregate_id, event_type, payload JSONB, created_at, published_at?` *(the decoupling/extension seam)*
**notifications** — `id, user_id FK, channel (push|sms|email|inapp), template, payload JSONB, status, sent_at?`
**devices** — `id, user_id FK, platform, push_token, last_seen_at`
**referrals** — `id, referrer_user_id FK, referee_user_id? FK, code (unique), reward_status, metadata` *(a granted reward posts a `bonus` ledger entry to the referrer's wallet)*
**learner_progress** — `id, learner_user_id FK, track_id? FK, streak_days, last_active_on, predicted_band?, totals JSONB` *(durable gamification/progress state behind `GET /me/progress`; not purely derived)*
**feature_flags** — `id, key (unique), is_enabled, rules JSONB`

### 2.11 Canonical money flows (so nothing is left implicit)
Each flow is one balanced `txn_group_id` in the ledger:
- **Learner top-up:** gateway webhook → credit `user_wallet`, debit `gateway_clearing`; emit receipt invoice.
- **Pack/pass purchase:** as above, plus issue an `entitlement`.
- **Lesson charge:** consume entitlement *or* debit `user_wallet`; split the value → credit `platform_revenue` (fee) + `tutor_payable` (tutor net); book a `tutor_earning` (subledger) referencing the same group.
- **Tutor payout:** payout run → debit `tutor_payable`, credit `gateway_clearing`; set earnings `paid` with `payout_id`; send via `DisbursementProvider`.
- **Refund (incl. auto-refund on technical failure):** reverse the lesson charge → credit `user_wallet` / restore entitlement, debit `platform_revenue`/`tutor_payable` as applicable.
- **B2B seat purchase:** invoice issued → paid via `payment_transaction` → seats become `entitlements`.

### 2.12 Indexing & scale notes
- Hot lookups: `users(phone)`, `tutor_profiles(status)`, presence (Redis), `ledger_entries(wallet_id, created_at)`, `payment_transactions(idempotency_key unique)`, `sessions(learner_user_id, started_at)`.
- Partition high-volume tables (`ledger_entries`, `sessions`, `outbox_events`, `audit_logs`) by time when they grow.
- Reporting reads go to **read models / a warehouse**, never against the transactional ledger.

---

## 3. API Design

### 3.1 Conventions (the contract that makes it extensible)
- **Base:** `https://api.fluentbd.com/api/v1` — version in the path; only additive changes within v1.
- **Auth:** `Authorization: Bearer <jwt>`; refresh via `/auth/refresh`. Scopes/roles enforced server-side.
- **Idempotency:** money-moving POSTs require `Idempotency-Key: <uuid>`.
- **Pagination:** cursor-based — `?limit=20&cursor=…` → `{ data: [...], next_cursor }`. (Cursors scale where offsets don't.)
- **Filtering/sorting:** `?filter[status]=verified&filter[track]=ielts&sort=-rating`.
- **Field expansion (avoid N+1, stay additive):** `?expand=tutor,track`.
- **Localization:** `Accept-Language: bn` selects content language where applicable.
- **Standard envelope:**
```json
{ "data": { ... }, "meta": { ... } }
```
- **Standard error:**
```json
{ "error": { "code": "wallet_insufficient_funds", "message": "…", "details": {} } }
```
- **Deprecation:** removing/changing a field requires `/v2` + a `Sunset` header window on v1.
- **Webhooks (outbound, extensibility for integrators):** consumers subscribe to event types; payloads are signed.

### 3.2 Endpoint catalogue (representative — grouped by context)

**Auth & identity**
```
POST   /auth/otp/request           { phone }            → otp challenge
POST   /auth/otp/verify            { phone, code }      → { access, refresh, user }
POST   /auth/refresh               { refresh }          → { access }
POST   /auth/logout
GET    /me                                              → current user profile
PATCH  /me                         { display_name, locale, … }
GET    /users/{id}                                      → public profile
```

**Tutor (supply side)**
```
POST   /tutor/applications         { profile, intro_video }       → application
GET    /tutor/me                                                  → tutor profile + status
PATCH  /tutor/me                   { headline, bio, tracks[], … }
PUT    /tutor/me/availability      { online_now } | { slots[] }
GET    /tutor/me/earnings          ?from=&to=                     → accruals
GET    /tutor/me/payouts
```

**Discovery & matching (learner side)**
```
GET    /tutors                     ?online=true&track=ielts&accent=&sort=-rating   (cursor)
GET    /tutors/{id}
GET    /tutors/{id}/reviews
POST   /favourites                 { tutor_id }
DELETE /favourites/{tutor_id}
GET    /favourites
POST   /bookings                   { tutor_id, scheduled_start, duration_min }
GET    /bookings                   ?status=booked
DELETE /bookings/{id}
```

**Sessions (live + AI + group share one resource)**
```
POST   /sessions                   { type, tutor_id?, track_id?, mode }   → session + join token
POST   /sessions/{id}/end
GET    /sessions                   ?type=&from=                            (cursor)
GET    /sessions/{id}
GET    /sessions/{id}/recording                                           → signed URL
GET    /sessions/{id}/feedback
POST   /sessions/{id}/review       { score, text }
```

**AI tier — (Stage 2)**
```
GET    /ai/scenarios               ?track=ielts                          (Stage 2)
POST   /ai/conversations           { scenario_id?, track_id? }           (Stage 2)
POST   /ai/conversations/{id}/turns{ audio|text }                        (Stage 2; or WS stream)
GET    /me/exercises               ?status=assigned                      (Stage 2; AI-generated)
PATCH  /me/exercises/{id}          { status: done }                      (Stage 2)
```
**Progress (Stage 1 — works with human lessons too)**
```
GET    /me/progress                                                       → bands, streaks, trends
```

**Curriculum & certificates**
```
GET    /tracks                                                            (data-driven list)
GET    /tracks/{id}/lessons                                               (cursor)
GET    /lessons/{id}
GET    /me/certificates
GET    /certificates/{share_token}                                        (public)
```

**Wallet, payments, entitlements & products**
```
GET    /wallet                                                            → balance + currency
GET    /wallet/ledger              ?from=&to=                             (cursor)
GET    /me/entitlements            ?status=active                         → packs / passes / seats
GET    /products                   ?track=&type=                          (regional pricing)
POST   /payments/topup             { product_id }   [Idempotency-Key]     → { redirect_url, txn }
POST   /purchases                  { product_id }   [Idempotency-Key]     → purchase (+entitlement)
GET    /payments/{id}                                                     → status
GET    /me/receipts                ?from=&to=                             → paid receipts (cursor)
GET    /receipts/{id}                                                     → receipt (pdf_ref)
POST   /sessions/{id}/refund       { reason }       [Idempotency-Key]     → refund to wallet/entitlement
POST   /webhooks/payments/{provider}                                      (server-to-server, signed)
```

**Engagement**
```
GET    /notifications              ?unread=true
PATCH  /notifications/{id}         { read: true }
POST   /devices                    { platform, push_token }
GET    /me/referral                                                       → code + status
POST   /referrals/redeem           { code }
```

**B2B**
```
POST   /orgs                       { name }
GET    /orgs/{id}
POST   /orgs/{id}/members          { user_ref, role }
DELETE /orgs/{id}/members/{userId}
POST   /orgs/{id}/subscriptions    { seats, plan, period }  [Idempotency-Key]  → subscription + invoice
GET    /orgs/{id}/invoices         ?status=                                     (cursor)
GET    /orgs/{id}/invoices/{invoiceId}                                          → invoice (pdf_ref)
POST   /orgs/{id}/invoices/{invoiceId}/pay   { method }   [Idempotency-Key]     → redirect / bank ref
GET    /orgs/{id}/usage            ?from=&to=                             → seats, minutes, outcomes
```

**Back-office / admin (RBAC-gated; same services, elevated scopes — never a side door around the ledger)**
```
GET    /admin/tutor-verifications  ?decision=pending
POST   /admin/tutor-verifications/{id}/decision   { decision, notes }
GET    /admin/moderation/reports   ?status=open
POST   /admin/moderation/reports/{id}/resolve     { action }
GET    /admin/users                ?query=
POST   /admin/users/{id}/suspend   { reason }
GET    /admin/finance/reconciliation              ?date=                  → ledger vs settlement
POST   /admin/finance/adjustments  { wallet_id, amount_minor, reason }    (writes ledger entries)
POST   /admin/payout-runs          { scheduled_for }
GET    /admin/payout-runs/{id}                                            → run detail + payouts
POST   /admin/payouts/{id}/retry                                          (re-attempt failed disbursement)
POST   /admin/refunds              { session_id|payment_id, reason }      → refund (ledger-logged)
GET    /admin/invoices             ?status=&payer=                        (cursor)
GET    /admin/metrics              ?metric=&from=&to=                     → KPIs
GET    /admin/audit-logs           ?actor=&target=                       (cursor)
GET    /admin/feature-flags  ·  PATCH /admin/feature-flags/{key}
```

### 3.3 How a new feature plugs in (worked examples)
- **New track "Public speaking":** INSERT into `tracks` (+ products, + lessons). It appears in `GET /tracks`, tutors opt in via `tutor_tracks`, sessions reference it. **Zero code.**
- **New market "Pakistan":** INSERT `markets`, `products` (PKR), `payment_methods`, `market_provider_config`. Add a payment adapter only if the provider is new. API and schema unchanged.
- **New language UI/content:** INSERT `languages`; add content rows with that `language_id`; `Accept-Language` resolves it. No migration.
- **New revenue source (e.g., paid AI minutes):** new `entry_type` value + `ref_type` — ledger and reconciliation already handle it. No new tables.
- **B2B invoice:** org buys seats → `org_subscription` + `invoice` issued → paid via `payment_transaction` → seat `entitlements` granted to members. Same ledger, same products.
- **New payout country:** add a `disbursement` row to `market_provider_config` + an adapter if the rail is new (e.g. a Pakistan payout provider). Earnings, payout runs and the ledger are unchanged.
- **New integration (e.g., partner LMS):** subscribe to `outbox_events` via a webhook. Core untouched.

---

## 4. Diagram index
- **ERD:** `FluentBD_ERD.mermaid` — entities and relationships (renderable, editable).
- **System architecture:** `FluentBD_System_Architecture.mermaid` — clients, gateway, bounded contexts, planes, providers.

Both are Mermaid (text) so they live in the repo and evolve with the schema.

---

## 5. Decisions to confirm (engineering)
1. **Monolith granularity at launch** — single deployable vs a couple (e.g., split media/AI immediately).
2. **Ledger model depth** — full double-entry with explicit `ledger_accounts` (recommended) vs simplified single-sided entries early.
3. **Presence store** — Redis only vs Redis + durable mirror.
4. **API auth** — first-party JWT only vs an identity provider (sets up B2B SSO later).
5. **Outbox transport** — DB-polling workers vs a managed message bus.
6. **Recording storage region & retention** — cost vs replay value vs privacy.
7. **Disbursement provider for tutor payouts** — bKash Disbursement vs Nagad payout vs bank transfer (and the minimum-payout threshold).
8. **Invoice numbering & tax** — per-market sequence format and whether VAT applies at launch (affects receipts and B2B invoices).

*This document is meant to evolve with the product. Keep the Eight Extensibility Rules (§0) pinned in the engineering handbook; they are the contract that keeps the larger future plan cheap to build.*
