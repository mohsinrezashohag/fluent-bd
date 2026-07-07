# FluentBD — Demo & Manual Test Guide

This guide walks you through testing the whole platform end-to-end with a realistic, pre-built dataset
(`pnpm db:seed:demo`). Every demo account logs in with the **real phone-OTP flow** — there is no bypass;
you just read the one-time code from the API server's terminal.

> The demo seed is **separate** from the reference seed (`db:seed`) and only ever touches your local dev
> database. Every demo row is tagged `metadata.demo = true`. Never run `db:seed:demo` against production.

---

## 1. Setup

Prerequisites: **Node + pnpm**, a running **PostgreSQL**, and `apps/api/.env` with a valid `DATABASE_URL`
(copy `apps/api/.env.example` if needed). Each front-end reads the API URL from its own `.env.local`
(`NEXT_PUBLIC_API_BASE_URL=http://localhost:3000/api/v1`) — copy each app's `.env.example` to `.env.local`
once.

```bash
pnpm install            # install workspace deps
pnpm db:migrate         # apply DB migrations
pnpm db:seed            # reference data (catalogue + ledger accounts) — required first
pnpm db:seed:demo       # the demo dataset (idempotent; prints the account summary)
```

Then start the three apps in **separate terminals** (keep the API terminal visible — that's where OTP
codes appear):

```bash
pnpm --filter api dev                         # API → http://localhost:3000  (watch this for OTP codes)
PORT=3001 pnpm --filter @fluentbd/web dev      # Learner + Tutor web → http://localhost:3001
PORT=3002 pnpm --filter @fluentbd/admin dev    # Staff back-office → http://localhost:3002
```

> Windows PowerShell: set the port first, e.g. `$env:PORT=3001; pnpm --filter @fluentbd/web dev`.
> The web app serves **both** the learner experience (`/practice`) and the tutor experience (`/tutor` — via
> the **Teach** link in the top bar). The admin app is separate.

---

## 2. Logging in — phone-OTP (where to find the code)

1. Open the app and go to the sign-in screen; enter a demo **phone number** (below) and tap **Send code**.
2. **Look at the API server's terminal.** The dev SMS provider prints the code, e.g.:

   ```
   [Nest] LOG [ConsoleSmsProvider] [OTP -> +8801711110006] code: 481920 (valid 300s)
   ```

3. Type those **6 digits** into the app and tap **Verify**. That's it — real OTP, no shortcuts.

> A code is valid ~5 minutes, and you can only request a new one every few minutes (resend cooldown). If
> "Send code" seems to do nothing, you probably just need to read the code already printed in the API log.

---

## 3. Demo accounts

All phones are in the `+88017111100XX` block; all are tagged `demo:true`. Tutors are also learners (so they
can use both sides of the app).

| Name | Role | Phone | What it's for / state |
|---|---|---|---|
| Demo Staff | staff | `+8801711110001` | The admin back-office (`:3002`). Vetting, moderation, finance, payouts. |
| Ayesha Rahman | tutor | `+8801711110002` | **Fully ready**: verified · KYC approved · kids-approved · **online** · has availability + earnings + reviews. The tutor to demo "ready to teach & be paid". |
| Rahim Khan | tutor | `+8801711110003` | **Pending** — a verification is **awaiting vetting** in the admin queue. KYC pending. |
| Nadia Islam | tutor | `+8801711110004` | **Verified but offline** (won't show under "online now"). |
| Kabir Hasan | tutor | `+8801711110005` | **Submitted a certificate** — also **awaiting a vetting decision**. |
| Tania Akter | learner | `+8801711110006` | Wallet funded **৳600** (after 2 lessons), a streak, reviews, a referral code. |
| Sajid Alam | learner | `+8801711110007` | Wallet funded **৳600** (after 1 lesson). |
| Mim Chowdhury | learner | `+8801711110008` | Holds an **active 10-lesson pack (9 left)** — demoes entitlement-before-wallet charging. |
| Pavel Roy | learner | `+8801711110009` | **Empty wallet** — use this one to demo the **top-up** flow. |
| Acme Admin | org admin | `+8801711110010` | B2B org "Acme English Academy" (5 seats). |
| Acme Learner | org member | `+8801711110011` | Has a **seat entitlement** — seat-funded lessons. |

**Also seeded:** 4 completed lessons (→ accrued tutor earnings, learner progress, reviews), **1 already-paid
payout** for Ayesha, **2 open moderation reports**, a referral code **`WELCOME-TANIA`**, and the B2B org.

> Pricing in the pilot is a **flat platform rate of ৳10/minute** with a 20% platform commission (there is no
> per-tutor rate field yet). A 30-minute lesson = ৳300 gross → ৳60 fee + ৳240 to the tutor.

---

## 4. Walkthroughs

### (a) Learner loop — find a tutor, top up, take a lesson
Open **http://localhost:3001** and sign in as **Pavel** (`+8801711110009`, empty wallet).

1. **Practice tab** → you land on discovery. Toggle **Online now** → **Ayesha** appears (verified + online).
   *Expected:* a tutor card with her headline, band 7.5, rating ★4.7, and a green "Online now" dot.
2. Tap the **♡** on her card to favourite, then the **Favourites** tab → she's there.
3. **Wallet tab** → balance is empty. Under **Top up & packs**, tap **Top up** on the ৳200 product.
   *Expected:* a payment is initiated, then a **"Simulate payment (dev)"** completion runs and the
   **balance rises to ৳200**. (This mimics the gateway redirect + settlement, in dev.)
4. Back to **Practice** → open **Ayesha** → **Start lesson** → pick **Audio/Video** → **Start now**.
   *Expected:* the live lesson screen (mock room) with a running timer + a video/audio toggle.
5. Tap **End lesson**. *Expected:* a charge summary — **"Charged to your wallet balance"** and the wallet
   drops by ৳300 (a 30-min lesson). (Sign in as **Mim** instead to see **"covered by your pack/pass"** and
   the pack drop from 9 → 8 — entitlement is consumed before the wallet.)
6. **Progress tab** → a **streak** and lesson totals. **Alerts tab** → a "Lesson complete" notification.

### (b) Tutor loop — go online, see earnings, payout history
Sign in as **Ayesha** (`+8801711110002`) at **http://localhost:3001**, then tap **Teach** (top bar).

1. **Dashboard** → profile **verified**, **KYC approved**, an **online/offline** toggle, and an earnings
   summary (Accrued vs Paid). Toggle yourself **Online**.
2. **Profile** → edit headline/bio, pick taught tracks (IELTS + General), and set **availability** slots.
3. **Sessions** → your completed lessons (history). (An *active* session would show a "Join as host" button.)
4. **Earnings** → summary tiles (Accrued **৳480**, Paid **৳240**, Held ৳0), the itemised earnings (filter by
   accrued/paid/held), and **Payout history** showing **1 sent payout**.

### (c) Staff / admin loop — vet, moderate, pay out, reconcile
Open **http://localhost:3002** and sign in as **Demo Staff** (`+8801711110001`).

1. **Tutor vetting** → the queue shows **Rahim** and **Kabir** (pending verifications). Open one →
   **Approve** with a band (e.g. 7.0) and kids-approved on/off. *Expected:* that tutor flips to **verified**
   (re-check on the tutor side or in discovery).
2. **Moderation** → **2 open reports**. Resolve one (Actioned/Dismissed) with a note. *Expected:* it leaves
   the open queue.
3. **Finance → Payout runs** → **Execute payout run**. *Expected:* Ayesha's **remaining accrued** earnings
   (৳480) are paid → a new run with `sent` payouts; her Earnings screen now shows them as **paid**.
4. **Finance → Reconciliation** → pick **the date you ran `db:seed:demo`** (normally today). *Expected:*
   the BDT row is **reconciled** (gateway settlements == ledger top-ups; discrepancy 0). **Ledger accounts**
   → every currency **nets to zero** (no red banner). **Metrics** → active learners, lessons, ARPU, etc.

### (d) Referral & B2B (optional)
- **Referral:** sign in as **Tania** → her referral code is **`WELCOME-TANIA`** (a new learner could redeem it).
- **B2B:** sign in as **Acme Learner** (`+8801711110011`). They hold a **seat entitlement**, so starting and
  ending a lesson is **covered by the seat** (no wallet charge) — the org pays per subscription, not per wallet.

---

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| **No OTP / "Send code" did nothing** | Read the **API terminal** — the code is printed there (`[OTP -> …] code: …`). Make sure you used a demo phone and waited out the short resend cooldown. |
| **Can't see a tutor in discovery** | Only **verified + online** tutors show under "Online now". Ayesha is the ready one; Nadia is verified-but-offline; Rahim/Kabir are still pending (vet them first). |
| **"Insufficient funds" starting/ending a lesson** | Top up the wallet first (learner Wallet tab), or use Mim (pack) / Acme Learner (seat). |
| **Reconciliation shows "no activity" or a discrepancy** | Reconciliation is **per UTC day** — pick the date you actually ran `db:seed:demo`. A discrepancy usually means you ran `db:seed:demo` **before** `db:seed` (ledger accounts missing) — run `db:seed` then `db:seed:demo` again. |
| **Tutor pages bounce to "Become a tutor"** | That account isn't a tutor yet. Use a seeded tutor phone, or apply via **Teach → apply** (the role is granted and the app refreshes your token). |
| **Empty admin console** | The staff account must have the `staff` role — use `+8801711110001`. Admin runs on **:3002**. |

---

## 6. Resetting the demo

- **Refresh in place (most common):** just re-run it — the seed is **idempotent**, so re-running tops up
  nothing twice and never duplicates ledger entries:

  ```bash
  pnpm db:seed:demo
  ```

- **Clean baseline (start over):** there is no `db:reset` script. Drop & recreate the database (or point
  `DATABASE_URL` at a fresh one), then rebuild from scratch:

  ```bash
  # drop/recreate your database, e.g.:  dropdb fluentbd && createdb fluentbd
  pnpm db:migrate
  pnpm db:seed
  pnpm db:seed:demo
  ```

  (`pnpm db:studio` opens a browser DB explorer if you want to inspect or hand-tidy rows.)

> Re-seeding never deletes non-demo data; demo rows are identifiable by `metadata->>'demo' = 'true'` (and the
> `+88017111100XX` phone block / `*.demo@fluentbd.test` emails) if you ever need to remove just the demo set.
