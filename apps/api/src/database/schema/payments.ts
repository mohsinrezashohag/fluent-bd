// Payments context — wallets, double-entry ledger, entitlements, payment transactions, purchases,
// invoices (CLAUDE.md §6; TD §2.7). HIGHEST-CARE schema. Money is stored as INTEGER MINOR UNITS in
// bigint columns + a currency code — never floats (§6.3). References to other contexts
// (owner_user_id, method_id, product_id, payer_id) are plain UUIDs with NO database FK, per §7 and
// migrations #1–#2. Cyclic FK (entitlements.source_purchase_id → purchases) and the zero-sum
// backstop trigger are added as custom SQL steps in the migration.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const ledgerDirectionEnum = pgEnum('ledger_direction', ['debit', 'credit']);

export const wallets = pgTable(
  'wallets',
  {
    ...auditColumns,
    ownerUserId: uuid('owner_user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    currency: text('currency').notNull(),
    // Cached projection only — the ledger is the source of truth; never mutate directly (§6.1).
    balanceCachedMinor: bigint('balance_cached_minor', { mode: 'number' }).notNull().default(0),
  },
  (t) => [uniqueIndex('wallets_owner_currency_uq').on(t.ownerUserId, t.currency)],
);

// Seeded data: user_wallet, platform_revenue, tutor_payable, gateway_clearing, tax_payable, promo.
export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    ...auditColumns,
    code: text('code').notNull(),
    kind: text('kind').notNull(),
  },
  (t) => [uniqueIndex('ledger_accounts_code_uq').on(t.code)],
);

// IMMUTABLE, append-only record — NO updated_at / deleted_at by design (§6.1; deviation flagged §0).
// Corrections are new reversing entries, never edits. Amounts are positive; direction carries sign.
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`),

    txnGroupId: uuid('txn_group_id').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => ledgerAccounts.id), // within payments
    walletId: uuid('wallet_id').references(() => wallets.id), // within payments
    direction: ledgerDirectionEnum('direction').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    entryType: text('entry_type').notNull(), // topup|lesson_spend|refund|bonus|payout|fee|tax|… (data, not enum)
    refType: text('ref_type'), // polymorphic source ref_type
    refId: uuid('ref_id'), // polymorphic source ref_id (no DB FK)
    idempotencyKey: text('idempotency_key'),
  },
  (t) => [
    index('ledger_entries_wallet_created_idx').on(t.walletId, t.createdAt),
    index('ledger_entries_txn_group_idx').on(t.txnGroupId),
    index('ledger_entries_ref_idx').on(t.refType, t.refId),
    // Idempotency: a key may be used at most once, but only when present (partial unique).
    uniqueIndex('ledger_entries_idem_uq')
      .on(t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check('ledger_entries_amount_positive', sql`${t.amountMinor} > 0`),
  ],
);

// Non-money grants (packs/passes/seats). Charging consumes these before the money wallet (§6.8).
export const entitlements = pgTable(
  'entitlements',
  {
    ...auditColumns,
    ownerUserId: uuid('owner_user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    kind: text('kind').notNull(), // lesson_pack | pass | bundle | seat
    sourcePurchaseId: uuid('source_purchase_id'), // cyclic FK → purchases.id, added via custom SQL
    sourceOrgSubscriptionId: uuid('source_org_subscription_id'), // cross-context → b2b.org_subscriptions.id (no DB FK; §7)
    remainingUnits: integer('remaining_units'), // packs only
    expiresAt: timestamp('expires_at', { withTimezone: true }), // passes/seats
    status: text('status').notNull().default('active'), // active | consumed | expired
  },
  (t) => [
    index('entitlements_owner_status_idx').on(t.ownerUserId, t.status),
    // A member holds at most ONE active seat per org subscription (period) — makes the lazy seat
    // claim idempotent per (member, subscription) under concurrent lessons (TD §2.9; B2B seat billing).
    uniqueIndex('entitlements_seat_member_uq')
      .on(t.sourceOrgSubscriptionId, t.ownerUserId)
      .where(sql`${t.kind} = 'seat' and ${t.deletedAt} is null`),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    ...auditColumns,
    payerType: text('payer_type').notNull(), // user | organization
    payerId: uuid('payer_id').notNull(), // polymorphic payer (no DB FK)
    number: text('number').notNull(), // per-market sequence
    currency: text('currency').notNull(),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('draft'), // draft|issued|paid|void
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    pdfRef: text('pdf_ref'),
  },
  (t) => [
    uniqueIndex('invoices_number_uq').on(t.number),
    index('invoices_payer_idx').on(t.payerType, t.payerId),
  ],
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    ...auditColumns,
    payerType: text('payer_type').notNull(), // user | organization
    payerId: uuid('payer_id').notNull(), // polymorphic payer (no DB FK)
    provider: text('provider').notNull(),
    aggregatorRef: text('aggregator_ref'),
    methodId: uuid('method_id'), // cross-context → catalogue.payment_methods.id (no DB FK; §7)
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('initiated'), // initiated|paid|failed|expired
    invoiceId: uuid('invoice_id').references(() => invoices.id), // within payments
    webhookVerifiedAt: timestamp('webhook_verified_at', { withTimezone: true }),
    idempotencyKey: text('idempotency_key'),
  },
  (t) => [
    uniqueIndex('payment_tx_idem_uq')
      .on(t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('payment_tx_payer_idx').on(t.payerType, t.payerId),
    check('payment_tx_amount_positive', sql`${t.amountMinor} > 0`),
  ],
);

export const invoiceLineItems = pgTable('invoice_line_items', {
  ...auditColumns,
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id), // within payments
  description: text('description').notNull(),
  quantity: integer('quantity').notNull().default(1),
  unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  taxRate: numeric('tax_rate', { precision: 5, scale: 4 }).notNull().default('0'), // a rate, not money
});

export const purchases = pgTable(
  'purchases',
  {
    ...auditColumns,
    payerType: text('payer_type').notNull(),
    payerId: uuid('payer_id').notNull(), // polymorphic payer (no DB FK)
    productId: uuid('product_id').notNull(), // cross-context → catalogue.products.id (no DB FK; §7)
    paymentTransactionId: uuid('payment_transaction_id').references(() => paymentTransactions.id), // within payments
    quantity: integer('quantity').notNull().default(1),
    grantsEntitlementId: uuid('grants_entitlement_id').references(() => entitlements.id), // within payments
    status: text('status').notNull().default('pending'),
  },
  (t) => [index('purchases_payer_idx').on(t.payerType, t.payerId)],
);
