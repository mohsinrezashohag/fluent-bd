import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import * as b2b from './b2b';
import * as catalogue from './catalogue';
import * as curriculum from './curriculum';
import * as engagement from './engagement';
import * as identity from './identity';
import * as matching from './matching';
import * as payments from './payments';
import * as payouts from './payouts';
import * as platform from './platform';
import * as sessions from './sessions';

// Tables grouped by bounded context. A database FK may only point WITHIN a context (CLAUDE.md §7);
// references across contexts are stored as plain UUIDs with no FK.
const contexts: Record<string, PgTable[]> = {
  catalogue: [
    catalogue.languages,
    catalogue.markets,
    catalogue.tracks,
    catalogue.goals,
    catalogue.accents,
    catalogue.skillLevels,
    catalogue.products,
    catalogue.paymentMethods,
    catalogue.marketProviderConfig,
  ],
  identity: [
    identity.users,
    identity.userRoles,
    identity.learnerProfiles,
    identity.tutorProfiles,
    identity.tutorTracks,
    identity.tutorVerifications,
    identity.kycRecords,
  ],
  curriculum: [curriculum.lessons, curriculum.certificates],
  matching: [matching.tutorAvailability, matching.presence, matching.favourites, matching.bookings],
  sessions: [
    sessions.sessions,
    sessions.sessionParticipants,
    sessions.sessionFeedback,
    sessions.sessionExercises,
    sessions.reviews,
  ],
  payments: [
    payments.wallets,
    payments.ledgerAccounts,
    payments.ledgerEntries,
    payments.entitlements,
    payments.invoices,
    payments.paymentTransactions,
    payments.invoiceLineItems,
    payments.purchases,
  ],
  payouts: [payouts.tutorEarnings, payouts.payoutRuns, payouts.payouts],
  platform: [
    platform.reports,
    platform.roles,
    platform.permissions,
    platform.rolePermissions,
    platform.auditLogs,
    platform.outboxEvents,
    platform.featureFlags,
  ],
  engagement: [
    engagement.notifications,
    engagement.devices,
    engagement.referrals,
    engagement.learnerProgress,
  ],
  b2b: [b2b.organizations, b2b.orgMembers, b2b.orgSubscriptions],
};

const allTables = Object.values(contexts).flat();

const AUDIT_COLUMNS = ['created_at', 'updated_at', 'deleted_at', 'metadata'];
// ledger_entries is an immutable, append-only record by design (§6.1) — no updated_at/deleted_at.
const IMMUTABLE_TABLES = new Set(['ledger_entries']);

describe('schema invariants (CLAUDE.md §6/§7/§8)', () => {
  it('covers all 52 tables across the ten migrated contexts', () => {
    expect(allTables).toHaveLength(52);
  });

  it('every table carries the audit spine, except immutable ledger_entries (§8 / §6.1)', () => {
    for (const table of allTables) {
      const { name, columns } = getTableConfig(table);
      const columnNames = columns.map((c) => c.name);
      if (IMMUTABLE_TABLES.has(name)) {
        expect(columnNames).toContain('created_at');
        expect(columnNames).toContain('metadata');
        expect(columnNames).not.toContain('updated_at');
        expect(columnNames).not.toContain('deleted_at');
      } else {
        for (const required of AUDIT_COLUMNS) {
          expect(columnNames).toContain(required);
        }
      }
    }
  });

  it('every primary key is a UUID (§8)', () => {
    for (const table of allTables) {
      const pkColumns = getTableConfig(table).columns.filter((c) => c.primary);
      expect(pkColumns.length).toBeGreaterThan(0);
      for (const pk of pkColumns) {
        expect(pk.getSQLType()).toBe('uuid');
      }
    }
  });

  it('money is stored as integer/bigint minor units, never a float (§6.3)', () => {
    // Migration #1 product prices are integer; the ledger/money core uses bigint. Both are exact.
    expect(
      getTableConfig(catalogue.products)
        .columns.find((c) => c.name === 'price_minor')
        ?.getSQLType(),
    ).toBe('integer');

    const bigintMoney: Array<[PgTable, string]> = [
      [payments.wallets, 'balance_cached_minor'],
      [payments.ledgerEntries, 'amount_minor'],
      [payments.paymentTransactions, 'amount_minor'],
      [payments.invoices, 'total_minor'],
      [payouts.payouts, 'amount_minor'],
      [payouts.tutorEarnings, 'net_minor'],
    ];
    for (const [table, column] of bigintMoney) {
      expect(
        getTableConfig(table)
          .columns.find((c) => c.name === column)
          ?.getSQLType(),
      ).toBe('bigint');
    }
  });

  it('idempotency indexes are partial-unique (unique only when the key is present, §6.2)', () => {
    const idemTables: PgTable[] = [payments.ledgerEntries, payments.paymentTransactions];
    for (const table of idemTables) {
      const idemIndex = getTableConfig(table).indexes.find((idx) =>
        idx.config.columns.some((c) => 'name' in c && (c as PgColumn).name === 'idempotency_key'),
      );
      expect(idemIndex?.config.unique).toBe(true);
      expect(idemIndex?.config.where).toBeDefined(); // partial predicate (WHERE idempotency_key IS NOT NULL)
    }
  });

  it('users.phone is unique', () => {
    const phoneIsUnique = getTableConfig(identity.users).indexes.some(
      (idx) =>
        idx.config.unique === true &&
        idx.config.columns.some((c) => 'name' in c && (c as PgColumn).name === 'phone'),
    );
    expect(phoneIsUnique).toBe(true);
  });

  it('no declared database foreign key crosses a bounded-context boundary (§7)', () => {
    const contextOf = new Map<string, string>();
    for (const [context, tables] of Object.entries(contexts)) {
      for (const table of tables) contextOf.set(getTableConfig(table).name, context);
    }

    for (const [context, tables] of Object.entries(contexts)) {
      for (const table of tables) {
        for (const fk of getTableConfig(table).foreignKeys) {
          const foreignTableName = getTableConfig(fk.reference().foreignTable).name;
          expect(contextOf.get(foreignTableName)).toBe(context);
        }
      }
    }
  });
});
