import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { entitlements } from '../database/schema';
import { ENTITLEMENT_KIND } from './payments.constants';

export type EntitlementRow = typeof entitlements.$inferSelect;

export interface IssueEntitlementInput {
  ownerUserId: string;
  kind: string;
  sourcePurchaseId?: string | null;
  sourceOrgSubscriptionId?: string | null;
  remainingUnits?: number | null;
  expiresAt?: Date | null;
}

export interface ClaimSeatInput {
  ownerUserId: string;
  sourceOrgSubscriptionId: string;
  expiresAt: Date;
}

/** Non-money grants (packs/passes). Consumed before the wallet at lesson charge (CLAUDE.md §6.8). */
@Injectable()
export class EntitlementsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** The oldest active entitlement that can cover one lesson: a pack with units left, an unexpired
   *  pass, or a claimed B2B seat (a seat behaves like a pass — unlimited within its period). */
  async findValidForLearner(
    learnerUserId: string,
    now = new Date(),
  ): Promise<EntitlementRow | null> {
    const [row] = await this.db
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.ownerUserId, learnerUserId),
          eq(entitlements.status, 'active'),
          isNull(entitlements.deletedAt),
          or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
          or(isNull(entitlements.remainingUnits), gt(entitlements.remainingUnits, 0)),
        ),
      )
      .orderBy(asc(entitlements.createdAt))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<EntitlementRow | null> {
    const [row] = await this.db.select().from(entitlements).where(eq(entitlements.id, id)).limit(1);
    return row ?? null;
  }

  /** A learner's entitlements (newest first), optionally filtered by status — for the wallet view. */
  async listByOwner(ownerUserId: string, status?: string): Promise<EntitlementRow[]> {
    const conditions: SQL[] = [
      eq(entitlements.ownerUserId, ownerUserId),
      isNull(entitlements.deletedAt),
    ];
    if (status) conditions.push(eq(entitlements.status, status));
    return this.db
      .select()
      .from(entitlements)
      .where(and(...conditions))
      .orderBy(desc(entitlements.createdAt));
  }

  /** Issue a new entitlement to a buyer within the purchase transaction. Returns its id. */
  async issueWithinTx(tx: DrizzleTx, input: IssueEntitlementInput): Promise<string> {
    const [row] = await tx
      .insert(entitlements)
      .values({
        ownerUserId: input.ownerUserId,
        kind: input.kind,
        sourcePurchaseId: input.sourcePurchaseId ?? null,
        sourceOrgSubscriptionId: input.sourceOrgSubscriptionId ?? null,
        remainingUnits: input.remainingUnits ?? null,
        expiresAt: input.expiresAt ?? null,
        status: 'active',
      })
      .returning({ id: entitlements.id });
    return row!.id;
  }

  /** Lazily claim one B2B seat for a member against an org subscription (TD §2.9). Idempotent per
   *  (member, subscription) via the partial unique index: a concurrent first lesson hits the conflict
   *  and re-selects the same seat, so a member never holds more than one active seat per period. */
  async claimSeatWithinTx(tx: DrizzleTx, input: ClaimSeatInput): Promise<EntitlementRow> {
    await tx
      .insert(entitlements)
      .values({
        ownerUserId: input.ownerUserId,
        kind: ENTITLEMENT_KIND.SEAT,
        sourceOrgSubscriptionId: input.sourceOrgSubscriptionId,
        remainingUnits: null, // seat = unlimited within the period, like a pass
        expiresAt: input.expiresAt,
        status: 'active',
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.ownerUserId, input.ownerUserId),
          eq(entitlements.sourceOrgSubscriptionId, input.sourceOrgSubscriptionId),
          eq(entitlements.kind, ENTITLEMENT_KIND.SEAT),
          isNull(entitlements.deletedAt),
        ),
      )
      .limit(1);
    return row!;
  }

  /** Count active seats already claimed against a subscription (the consumed capacity). */
  async countActiveSeatsForSubscription(orgSubscriptionId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(*)` })
      .from(entitlements)
      .where(
        and(
          eq(entitlements.sourceOrgSubscriptionId, orgSubscriptionId),
          eq(entitlements.kind, ENTITLEMENT_KIND.SEAT),
          isNull(entitlements.deletedAt),
        ),
      );
    return Number(row?.n ?? 0);
  }

  /** Release a member's active seat (e.g. on leaving the org) so capacity frees up. */
  async releaseSeat(orgSubscriptionId: string, ownerUserId: string): Promise<void> {
    await this.db
      .update(entitlements)
      .set({ status: 'expired', deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(entitlements.sourceOrgSubscriptionId, orgSubscriptionId),
          eq(entitlements.ownerUserId, ownerUserId),
          eq(entitlements.kind, ENTITLEMENT_KIND.SEAT),
          isNull(entitlements.deletedAt),
        ),
      );
  }

  /** Consume one lesson. Packs decrement a unit (and flip to `consumed` at zero); passes are
   *  unlimited within validity, so nothing is decremented. */
  async consume(tx: DrizzleTx, entitlement: EntitlementRow): Promise<void> {
    if (entitlement.remainingUnits === null) return; // pass: no decrement
    await tx
      .update(entitlements)
      .set({
        remainingUnits: sql`${entitlements.remainingUnits} - 1`,
        status: sql`case when ${entitlements.remainingUnits} - 1 <= 0 then 'consumed' else ${entitlements.status} end`,
        updatedAt: new Date(),
      })
      .where(eq(entitlements.id, entitlement.id));
  }

  /** Reverse a consumption on refund: give the pack unit back and reactivate; passes just reactivate. */
  async restore(tx: DrizzleTx, entitlement: EntitlementRow): Promise<void> {
    if (entitlement.remainingUnits === null) {
      await tx
        .update(entitlements)
        .set({ status: 'active', updatedAt: new Date() })
        .where(eq(entitlements.id, entitlement.id));
      return;
    }
    await tx
      .update(entitlements)
      .set({
        remainingUnits: sql`${entitlements.remainingUnits} + 1`,
        status: 'active',
        updatedAt: new Date(),
      })
      .where(eq(entitlements.id, entitlement.id));
  }
}
