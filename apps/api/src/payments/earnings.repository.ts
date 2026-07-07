import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { tutorEarnings } from '../database/schema';
import { EARNING_STATUS } from './payments.constants';

export type EarningRow = typeof tutorEarnings.$inferSelect;

/** Context stored in an earning's metadata so a refund can reverse exactly the right movement. */
export interface ChargeMeta {
  txnGroupId: string;
  learnerUserId: string;
  fundedByEntitlement: boolean;
  entitlementId?: string;
}

export interface BookEarningInput {
  tutorUserId: string;
  sessionId: string;
  minutes: number;
  rateMinor: number;
  grossMinor: number;
  feeMinor: number;
  netMinor: number;
  currency: string;
  meta: ChargeMeta;
}

/**
 * Tutor-earnings subledger of `tutor_payable` (TD §2.8). Each accrued earning's net equals the
 * tutor_payable credit booked in the same txn_group, so the subledger reconciles with the GL.
 * Written within the money-core transaction alongside the ledger post.
 */
@Injectable()
export class EarningsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findBySession(sessionId: string): Promise<EarningRow | null> {
    const [row] = await this.db
      .select()
      .from(tutorEarnings)
      .where(and(eq(tutorEarnings.sessionId, sessionId), isNull(tutorEarnings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async book(tx: DrizzleTx, input: BookEarningInput): Promise<void> {
    await tx.insert(tutorEarnings).values({
      tutorUserId: input.tutorUserId,
      sessionId: input.sessionId,
      minutes: input.minutes,
      rateMinor: input.rateMinor,
      grossMinor: input.grossMinor,
      feeMinor: input.feeMinor,
      netMinor: input.netMinor,
      currency: input.currency,
      status: EARNING_STATUS.ACCRUED,
      metadata: input.meta,
    });
  }

  /** On refund the earning is reversed — no longer owed, and excluded from the tutor_payable
   *  reconciliation (its net was already reversed in the ledger). */
  async markReversed(tx: DrizzleTx, sessionId: string): Promise<void> {
    await tx
      .update(tutorEarnings)
      .set({ status: EARNING_STATUS.REVERSED, updatedAt: new Date() })
      .where(eq(tutorEarnings.sessionId, sessionId));
  }
}
