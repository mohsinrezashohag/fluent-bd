import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { ledgerAccounts, ledgerEntries, paymentTransactions } from '../database/schema';
import { ENTRY_TYPE } from '../payments/payments.constants';

/** payment_transactions.status the gateway sets once a webhook confirms collection (see topup.service). */
const PAYMENT_STATUS_PAID = 'paid';

/** Signed balance of a set of ledger entries — credit positive, debit negative. This MUST match the
 *  `ledger_entries_balanced` trigger and the wallet projection (CLAUDE.md §6). */
const SIGNED_SUM = sql<string>`coalesce(sum(case when ${ledgerEntries.direction} = 'credit' then ${ledgerEntries.amountMinor} else -${ledgerEntries.amountMinor} end), 0)`;

export interface LedgerAccountBalance {
  code: string;
  kind: string;
  currency: string | null; // null only for an account with zero entries
  balanceMinor: number;
  entryCount: number;
}

export interface LedgerIntegrity {
  currency: string;
  sumMinor: number;
}

export interface PaidSettlementRow {
  paymentTransactionId: string;
  amountMinor: number;
  currency: string;
}

export interface LedgerTopupRow {
  txnGroupId: string;
  paymentTransactionId: string | null; // ref_id → payment_transactions.id (null = orphan)
  amountMinor: number;
  currency: string;
}

/**
 * Read-only finance aggregations for the back-office (Reporting/BI, TD §2.12). SELECT/aggregation only —
 * never writes. Reads across the payments tables it does not own; permitted because Reporting/BI is the
 * documented read-model context (TD §1.2). The signed-sum convention mirrors the ledger trigger (§6).
 */
@Injectable()
export class FinanceRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Per-account balance derived from the signed sum of its entries, grouped by currency. */
  async ledgerAccountBalances(): Promise<LedgerAccountBalance[]> {
    const rows = await this.db
      .select({
        code: ledgerAccounts.code,
        kind: ledgerAccounts.kind,
        currency: ledgerEntries.currency,
        balanceMinor: SIGNED_SUM,
        entryCount: sql<string>`count(${ledgerEntries.id})`,
      })
      .from(ledgerAccounts)
      .leftJoin(ledgerEntries, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(isNull(ledgerAccounts.deletedAt))
      .groupBy(ledgerAccounts.code, ledgerAccounts.kind, ledgerEntries.currency)
      .orderBy(ledgerAccounts.code);

    return rows.map((r) => ({
      code: r.code,
      kind: r.kind,
      currency: r.currency,
      balanceMinor: Number(r.balanceMinor),
      entryCount: Number(r.entryCount),
    }));
  }

  /** Whole-ledger signed sum per currency — the double-entry invariant says every currency nets to 0. */
  async ledgerIntegrity(): Promise<LedgerIntegrity[]> {
    const rows = await this.db
      .select({ currency: ledgerEntries.currency, sumMinor: SIGNED_SUM })
      .from(ledgerEntries)
      .groupBy(ledgerEntries.currency);
    return rows.map((r) => ({ currency: r.currency, sumMinor: Number(r.sumMinor) }));
  }

  /** Paid payment_transactions whose settlement timestamp falls in [start, end) (the gateway truth). */
  async paidSettlementsInRange(start: Date, end: Date): Promise<PaidSettlementRow[]> {
    const settledAt = sql`coalesce(${paymentTransactions.webhookVerifiedAt}, ${paymentTransactions.createdAt})`;
    const rows = await this.db
      .select({
        paymentTransactionId: paymentTransactions.id,
        amountMinor: paymentTransactions.amountMinor,
        currency: paymentTransactions.currency,
      })
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.status, PAYMENT_STATUS_PAID),
          isNull(paymentTransactions.deletedAt),
          sql`${settledAt} >= ${start} and ${settledAt} < ${end}`,
        ),
      );
    return rows.map((r) => ({
      paymentTransactionId: r.paymentTransactionId,
      amountMinor: Number(r.amountMinor),
      currency: r.currency,
    }));
  }

  /** The `topup` wallet credits posted in [start, end) — the ledger's record of collection. Each links
   *  back to its payment_transaction via `ref_id` (CLAUDE.md §6 / TD §2.11). */
  async ledgerTopupsInRange(start: Date, end: Date): Promise<LedgerTopupRow[]> {
    const rows = await this.db
      .select({
        txnGroupId: ledgerEntries.txnGroupId,
        paymentTransactionId: ledgerEntries.refId,
        amountMinor: ledgerEntries.amountMinor,
        currency: ledgerEntries.currency,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.entryType, ENTRY_TYPE.TOPUP),
          eq(ledgerEntries.direction, 'credit'),
          sql`${ledgerEntries.createdAt} >= ${start} and ${ledgerEntries.createdAt} < ${end}`,
        ),
      );
    return rows.map((r) => ({
      txnGroupId: r.txnGroupId,
      paymentTransactionId: r.paymentTransactionId,
      amountMinor: Number(r.amountMinor),
      currency: r.currency,
    }));
  }
}
