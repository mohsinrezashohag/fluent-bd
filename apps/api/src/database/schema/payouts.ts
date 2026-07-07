// Payouts context — tutor_earnings (subledger of the tutor_payable ledger account), payout_runs,
// payouts (CLAUDE.md §6.4/§6.6; TD §2.8). Paid OUT via DisbursementProvider, never the collection
// gateway. Money is bigint minor units + currency, never floats (§6.3). Cross-context references
// (tutor_user_id, session_id, kyc_record_id) are plain UUIDs with NO database FK, per §7. The cyclic
// FK (tutor_earnings.payout_id → payouts) is added as a custom SQL step in the migration.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const tutorEarnings = pgTable(
  'tutor_earnings',
  {
    ...auditColumns,
    tutorUserId: uuid('tutor_user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    sessionId: uuid('session_id'), // cross-context → sessions.id (no DB FK; §7)
    payoutId: uuid('payout_id'), // cyclic FK → payouts.id, added via custom SQL
    minutes: integer('minutes').notNull().default(0),
    rateMinor: bigint('rate_minor', { mode: 'number' }).notNull(),
    grossMinor: bigint('gross_minor', { mode: 'number' }).notNull(),
    feeMinor: bigint('fee_minor', { mode: 'number' }).notNull(),
    netMinor: bigint('net_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('accrued'), // accrued | paid | held
  },
  (t) => [
    index('tutor_earnings_tutor_status_idx').on(t.tutorUserId, t.status),
    index('tutor_earnings_payout_idx').on(t.payoutId),
  ],
);

export const payoutRuns = pgTable('payout_runs', {
  ...auditColumns,
  scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('pending'), // pending|processing|done|failed
  totals: jsonb('totals')
    .notNull()
    .default(sql`'{}'::jsonb`),
});

export const payouts = pgTable(
  'payouts',
  {
    ...auditColumns,
    runId: uuid('run_id')
      .notNull()
      .references(() => payoutRuns.id), // within payouts
    tutorUserId: uuid('tutor_user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    method: text('method').notNull(),
    disbursementProvider: text('disbursement_provider').notNull(),
    providerRef: text('provider_ref'),
    status: text('status').notNull().default('pending'), // pending|sent|failed
    kycRecordId: uuid('kyc_record_id'), // cross-context → identity.kyc_records.id (no DB FK; §7)
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    index('payouts_run_idx').on(t.runId),
    index('payouts_tutor_idx').on(t.tutorUserId),
    check('payouts_amount_positive', sql`${t.amountMinor} > 0`),
  ],
);
