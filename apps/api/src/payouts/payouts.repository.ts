import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, count, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import { decodeCursor, encodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { payoutRuns, payouts } from '../database/schema';
import { RUN_STATUS } from './payouts.constants';

export type PayoutRunRow = typeof payoutRuns.$inferSelect;
export type PayoutRow = typeof payouts.$inferSelect;

export interface PayoutRunPage {
  rows: PayoutRunRow[];
  nextCursor: string | null;
}

export interface PayoutStatusCounts {
  total: number;
  pending: number;
  sent: number;
  failed: number;
}

export interface PayoutPage {
  rows: PayoutRow[];
  nextCursor: string | null;
}

export interface InsertPayoutInput {
  id: string;
  runId: string;
  tutorUserId: string;
  amountMinor: number;
  currency: string;
  method: string;
  disbursementProvider: string;
  status: string;
  kycRecordId: string;
}

export interface PayoutResult {
  status: string;
  providerRef: string | null;
  processedAt: Date;
}

/** Data access for `payout_runs` + `payouts` (the payouts context). */
@Injectable()
export class PayoutsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async createRun(scheduledFor: Date): Promise<PayoutRunRow> {
    const [row] = await this.db
      .insert(payoutRuns)
      .values({ scheduledFor, status: RUN_STATUS.PROCESSING })
      .returning();
    return row!;
  }

  async finishRun(runId: string, status: string, totals: Record<string, unknown>): Promise<void> {
    await this.db
      .update(payoutRuns)
      .set({ status, totals, updatedAt: new Date() })
      .where(eq(payoutRuns.id, runId));
  }

  async insertPayoutWithinTx(tx: DrizzleTx, input: InsertPayoutInput): Promise<void> {
    await tx.insert(payouts).values({
      id: input.id,
      runId: input.runId,
      tutorUserId: input.tutorUserId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      method: input.method,
      disbursementProvider: input.disbursementProvider,
      status: input.status,
      kycRecordId: input.kycRecordId,
    });
  }

  async findRun(runId: string): Promise<PayoutRunRow | null> {
    const [row] = await this.db.select().from(payoutRuns).where(eq(payoutRuns.id, runId)).limit(1);
    return row ?? null;
  }

  /** Cursor-paginated payout runs, newest first (CLAUDE.md §9). Read-only; the ledger is untouched. */
  async listRuns(limit: number, cursor: string | null): Promise<PayoutRunPage> {
    const conditions: SQL[] = [isNull(payoutRuns.deletedAt)];

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(
          lt(payoutRuns.createdAt, at),
          and(eq(payoutRuns.createdAt, at), lt(payoutRuns.id, id!)),
        )!,
      );
    }

    const rows = await this.db
      .select()
      .from(payoutRuns)
      .where(and(...conditions))
      .orderBy(desc(payoutRuns.createdAt), desc(payoutRuns.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  /** Per-run payout status counts in one grouped query → map (avoids loading every payout). */
  async statusCountsForRuns(runIds: string[]): Promise<Map<string, PayoutStatusCounts>> {
    const map = new Map<string, PayoutStatusCounts>();
    if (runIds.length === 0) return map;

    const rows = await this.db
      .select({ runId: payouts.runId, status: payouts.status, n: count() })
      .from(payouts)
      .where(inArray(payouts.runId, runIds))
      .groupBy(payouts.runId, payouts.status);

    for (const r of rows) {
      const c = map.get(r.runId) ?? { total: 0, pending: 0, sent: 0, failed: 0 };
      const n = Number(r.n);
      c.total += n;
      if (r.status === 'pending') c.pending += n;
      else if (r.status === 'sent') c.sent += n;
      else if (r.status === 'failed') c.failed += n;
      map.set(r.runId, c);
    }
    return map;
  }

  async listPayoutsForRun(runId: string): Promise<PayoutRow[]> {
    return this.db.select().from(payouts).where(eq(payouts.runId, runId));
  }

  /** A tutor's own payouts, newest first, cursor-paginated (owner-scoped read, CLAUDE.md §9). */
  async listByTutor(
    tutorUserId: string,
    limit: number,
    cursor: string | null,
  ): Promise<PayoutPage> {
    const conditions: SQL[] = [eq(payouts.tutorUserId, tutorUserId), isNull(payouts.deletedAt)];
    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(payouts.createdAt, at), and(eq(payouts.createdAt, at), lt(payouts.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(payouts)
      .where(and(...conditions))
      .orderBy(desc(payouts.createdAt), desc(payouts.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  async findPayout(payoutId: string): Promise<PayoutRow | null> {
    const [row] = await this.db.select().from(payouts).where(eq(payouts.id, payoutId)).limit(1);
    return row ?? null;
  }

  async updatePayoutResult(payoutId: string, result: PayoutResult): Promise<void> {
    await this.db
      .update(payouts)
      .set({
        status: result.status,
        providerRef: result.providerRef,
        processedAt: result.processedAt,
        updatedAt: new Date(),
      })
      .where(eq(payouts.id, payoutId));
  }
}
