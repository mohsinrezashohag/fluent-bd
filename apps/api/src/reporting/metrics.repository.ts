import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import {
  ledgerAccounts,
  ledgerEntries,
  paymentTransactions,
  sessions,
  tutorProfiles,
} from '../database/schema';
import { LEDGER_ACCOUNT } from '../payments/payments.constants';
import { SESSION_STATUS, SESSION_TYPE } from '../sessions/sessions.constants';

const PAYMENT_STATUS_PAID = 'paid';
const TUTOR_STATUS_VERIFIED = 'verified';

export interface CurrencyAmount {
  currency: string;
  amountMinor: number;
}

/**
 * Read-only KPI aggregations for the back-office (Reporting/BI, TD §2.12). SELECT/aggregation only. Counts
 * exclude `type='ai'` sessions — the pilot is human tutors only and AI is a dormant Stage-2 slot (§2).
 */
@Injectable()
export class MetricsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Distinct learners with a completed (non-AI) lesson started in [start, end). */
  async activeLearners(start: Date, end: Date): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(distinct ${sessions.learnerUserId})` })
      .from(sessions)
      .where(this.completedLessonRange(start, end));
    return Number(row?.n ?? 0);
  }

  /** Completed (non-AI) lessons started in [start, end). */
  async completedLessons(start: Date, end: Date): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(*)` })
      .from(sessions)
      .where(this.completedLessonRange(start, end));
    return Number(row?.n ?? 0);
  }

  /** Distinct tutors who taught a completed (non-AI) lesson in [start, end). */
  async activeTutors(start: Date, end: Date): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(distinct ${sessions.tutorUserId})` })
      .from(sessions)
      .where(this.completedLessonRange(start, end));
    return Number(row?.n ?? 0);
  }

  /** Verified tutors (the denominator for utilisation). */
  async verifiedTutors(): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(*)` })
      .from(tutorProfiles)
      .where(eq(tutorProfiles.status, TUTOR_STATUS_VERIFIED));
    return Number(row?.n ?? 0);
  }

  /** Gross money collected (Σ paid payment_transactions) per currency, settled in [start, end). */
  async grossCollected(start: Date, end: Date): Promise<CurrencyAmount[]> {
    const settledAt = sql`coalesce(${paymentTransactions.webhookVerifiedAt}, ${paymentTransactions.createdAt})`;
    const rows = await this.db
      .select({
        currency: paymentTransactions.currency,
        amountMinor: sql<string>`coalesce(sum(${paymentTransactions.amountMinor}), 0)`,
      })
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.status, PAYMENT_STATUS_PAID),
          isNull(paymentTransactions.deletedAt),
          sql`${settledAt} >= ${start} and ${settledAt} < ${end}`,
        ),
      )
      .groupBy(paymentTransactions.currency);
    return rows.map((r) => ({ currency: r.currency, amountMinor: Number(r.amountMinor) }));
  }

  /** Platform net revenue recognised in [start, end): the signed sum on the platform_revenue account. */
  async platformRevenue(start: Date, end: Date): Promise<CurrencyAmount[]> {
    const rows = await this.db
      .select({
        currency: ledgerEntries.currency,
        amountMinor: sql<string>`coalesce(sum(case when ${ledgerEntries.direction} = 'credit' then ${ledgerEntries.amountMinor} else -${ledgerEntries.amountMinor} end), 0)`,
      })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(
        and(
          eq(ledgerAccounts.code, LEDGER_ACCOUNT.PLATFORM_REVENUE),
          sql`${ledgerEntries.createdAt} >= ${start} and ${ledgerEntries.createdAt} < ${end}`,
        ),
      )
      .groupBy(ledgerEntries.currency);
    return rows.map((r) => ({ currency: r.currency, amountMinor: Number(r.amountMinor) }));
  }

  /** Completed, non-AI lessons whose `started_at` falls in [start, end). */
  private completedLessonRange(start: Date, end: Date) {
    return and(
      eq(sessions.status, SESSION_STATUS.COMPLETED),
      ne(sessions.type, SESSION_TYPE.AI),
      isNull(sessions.deletedAt),
      sql`${sessions.startedAt} >= ${start} and ${sessions.startedAt} < ${end}`,
    );
  }
}
