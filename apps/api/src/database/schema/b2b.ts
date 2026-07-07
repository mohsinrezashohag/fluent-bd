// B2B context — organizations, members, seat subscriptions (CLAUDE.md §4; TD §2.9). Within-context
// FKs point at organizations; market_id and member user_id are plain UUIDs to other contexts (no DB
// FK; §7). org_subscriptions.invoice_id is cross-context → payments.invoices and stays a plain UUID
// (it mirrors entitlements.source_org_subscription_id on the payments side).
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const orgMemberRoleEnum = pgEnum('org_member_role', ['admin', 'learner']);

export const organizations = pgTable('organizations', {
  ...auditColumns,
  name: text('name').notNull(),
  marketId: uuid('market_id'), // cross-context → catalogue.markets.id (no DB FK; §7)
  status: text('status').notNull().default('active'),
  billing: jsonb('billing')
    .notNull()
    .default(sql`'{}'::jsonb`),
});

export const orgMembers = pgTable(
  'org_members',
  {
    ...auditColumns,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id), // within b2b
    userId: uuid('user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    role: orgMemberRoleEnum('role').notNull(),
  },
  (t) => [uniqueIndex('org_members_org_user_uq').on(t.orgId, t.userId)],
);

export const orgSubscriptions = pgTable(
  'org_subscriptions',
  {
    ...auditColumns,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id), // within b2b
    seats: integer('seats').notNull(),
    plan: text('plan').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    status: text('status').notNull().default('active'),
    invoiceId: uuid('invoice_id'), // cross-context → payments.invoices.id (no DB FK; §7)
  },
  (t) => [index('org_subscriptions_org_idx').on(t.orgId)],
);
