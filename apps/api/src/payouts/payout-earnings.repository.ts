import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { decodeCursor, encodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { tutorEarnings } from '../database/schema';
import { EARNING_STATUS } from '../payments/payments.constants';

export type EarningRow = typeof tutorEarnings.$inferSelect;

export interface EarningPage {
  rows: EarningRow[];
  nextCursor: string | null;
}

export interface EarningsSummary {
  accruedNetMinor: number;
  paidNetMinor: number;
  heldNetMinor: number;
  currency: string | null;
}

/**
 * Payouts-context access to the `tutor_earnings` subledger for settlement. Reads accrued earnings and
 * flips them to paid/held as part of a payout run.
 */
@Injectable()
export class PayoutEarningsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A tutor's unpaid, payable earnings (accrued and not yet linked to a payout). */
  async findAccruedByTutor(tutorUserId: string): Promise<EarningRow[]> {
    return this.db
      .select()
      .from(tutorEarnings)
      .where(
        and(
          eq(tutorEarnings.tutorUserId, tutorUserId),
          eq(tutorEarnings.status, EARNING_STATUS.ACCRUED),
          isNull(tutorEarnings.payoutId),
          isNull(tutorEarnings.deletedAt),
        ),
      );
  }

  /** A tutor's own earnings, newest first, optional status filter, cursor-paginated (owner-scoped). */
  async listByTutor(
    tutorUserId: string,
    status: string | null,
    limit: number,
    cursor: string | null,
  ): Promise<EarningPage> {
    const conditions: SQL[] = [
      eq(tutorEarnings.tutorUserId, tutorUserId),
      isNull(tutorEarnings.deletedAt),
    ];
    if (status) conditions.push(eq(tutorEarnings.status, status));
    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(
          lt(tutorEarnings.createdAt, at),
          and(eq(tutorEarnings.createdAt, at), lt(tutorEarnings.id, id!)),
        )!,
      );
    }

    const rows = await this.db
      .select()
      .from(tutorEarnings)
      .where(and(...conditions))
      .orderBy(desc(tutorEarnings.createdAt), desc(tutorEarnings.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  /** Net totals by status for a tutor — for the earnings dashboard (accrued vs paid vs held). */
  async summaryByTutor(tutorUserId: string): Promise<EarningsSummary> {
    const rows = await this.db
      .select({
        status: tutorEarnings.status,
        net: sql<string>`coalesce(sum(${tutorEarnings.netMinor}), 0)`,
        currency: sql<string | null>`max(${tutorEarnings.currency})`,
      })
      .from(tutorEarnings)
      .where(and(eq(tutorEarnings.tutorUserId, tutorUserId), isNull(tutorEarnings.deletedAt)))
      .groupBy(tutorEarnings.status);

    const summary: EarningsSummary = {
      accruedNetMinor: 0,
      paidNetMinor: 0,
      heldNetMinor: 0,
      currency: null,
    };
    for (const r of rows) {
      const net = Number(r.net);
      if (r.currency) summary.currency = r.currency;
      if (r.status === EARNING_STATUS.ACCRUED) summary.accruedNetMinor = net;
      else if (r.status === EARNING_STATUS.PAID) summary.paidNetMinor = net;
      else if (r.status === EARNING_STATUS.HELD) summary.heldNetMinor = net;
    }
    return summary;
  }

  /** Distinct tutors with at least one accrued earning (the "all eligible" set). */
  async distinctTutorsWithAccrued(): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ tutorUserId: tutorEarnings.tutorUserId })
      .from(tutorEarnings)
      .where(
        and(
          eq(tutorEarnings.status, EARNING_STATUS.ACCRUED),
          isNull(tutorEarnings.payoutId),
          isNull(tutorEarnings.deletedAt),
        ),
      );
    return rows.map((r) => r.tutorUserId);
  }

  /** Link the given earnings to a payout and mark them paid — only while still accrued/unlinked. Returns
   *  the number actually updated; the caller asserts it matches (concurrency guard). */
  async markPaidWithinTx(tx: DrizzleTx, earningIds: string[], payoutId: string): Promise<number> {
    if (earningIds.length === 0) return 0;
    const updated = await tx
      .update(tutorEarnings)
      .set({ status: EARNING_STATUS.PAID, payoutId, updatedAt: new Date() })
      .where(
        and(
          inArray(tutorEarnings.id, earningIds),
          eq(tutorEarnings.status, EARNING_STATUS.ACCRUED),
          isNull(tutorEarnings.payoutId),
        ),
      )
      .returning({ id: tutorEarnings.id });
    return updated.length;
  }

  /** Withhold a tutor's accrued earnings from payout (e.g. KYC pending) — still owed (counts in
   *  tutor_payable), just not paid. */
  async markHeldByTutor(tutorUserId: string): Promise<void> {
    await this.db
      .update(tutorEarnings)
      .set({ status: EARNING_STATUS.HELD, updatedAt: new Date() })
      .where(
        and(
          eq(tutorEarnings.tutorUserId, tutorUserId),
          eq(tutorEarnings.status, EARNING_STATUS.ACCRUED),
          isNull(tutorEarnings.payoutId),
        ),
      );
  }

  /** Sum of net for a tutor's accrued earnings. */
  static sumNet(earnings: EarningRow[]): number {
    return earnings.reduce((total, e) => total + e.netMinor, 0);
  }

  /** Reconciliation helper: total net still owed (accrued + held) across all tutors. */
  async owedNetTotal(): Promise<number> {
    const [row] = await this.db
      .select({
        total: sql<number>`coalesce(sum(${tutorEarnings.netMinor}), 0)`,
      })
      .from(tutorEarnings)
      .where(
        and(
          inArray(tutorEarnings.status, [EARNING_STATUS.ACCRUED, EARNING_STATUS.HELD]),
          isNull(tutorEarnings.deletedAt),
        ),
      );
    return Number(row?.total ?? 0);
  }
}
