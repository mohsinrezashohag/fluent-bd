import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { encodeCursor, decodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { orgMembers, orgSubscriptions, organizations } from '../database/schema';
import { ORG_MEMBER_ROLE, SUBSCRIPTION_STATUS } from './b2b.constants';

export type OrganizationRow = typeof organizations.$inferSelect;
export type OrgMemberRow = typeof orgMembers.$inferSelect;
export type OrgSubscriptionRow = typeof orgSubscriptions.$inferSelect;
type OrgMemberRole = OrgMemberRow['role'];

export interface CreateSubscriptionInput {
  orgId: string;
  seats: number;
  plan: string;
  periodStart: Date;
  periodEnd: Date;
}

export interface SeatCoverageRow {
  orgSubscriptionId: string;
  seats: number;
  periodEnd: Date;
}

export interface CreateOrgInput {
  name: string;
  marketId?: string | null;
}

export interface AddMemberInput {
  orgId: string;
  userId: string;
  role: string;
}

export interface MemberPage {
  rows: OrgMemberRow[];
  nextCursor: string | null;
}

/** Data access for the B2B context (TD §2.9). Within-context FK to organizations; `user_id` and
 *  `market_id` are cross-context plain UUIDs (no DB FK; §7). */
@Injectable()
export class OrganizationsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async createOrgWithinTx(tx: DrizzleTx, input: CreateOrgInput): Promise<OrganizationRow> {
    const [row] = await tx
      .insert(organizations)
      .values({ name: input.name, marketId: input.marketId ?? null })
      .returning();
    return row!;
  }

  async addMemberWithinTx(tx: DrizzleTx, input: AddMemberInput): Promise<OrgMemberRow> {
    const [row] = await tx
      .insert(orgMembers)
      .values({ orgId: input.orgId, userId: input.userId, role: input.role as OrgMemberRole })
      .returning();
    return row!;
  }

  /** Reactivate a previously-removed (soft-deleted) member, applying the new role. */
  async reactivateMemberWithinTx(
    tx: DrizzleTx,
    memberId: string,
    role: string,
  ): Promise<OrgMemberRow> {
    const [row] = await tx
      .update(orgMembers)
      .set({ role: role as OrgMemberRole, deletedAt: null, updatedAt: new Date() })
      .where(eq(orgMembers.id, memberId))
      .returning();
    return row!;
  }

  async findOrgById(orgId: string): Promise<OrganizationRow | null> {
    const [row] = await this.db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, orgId), isNull(organizations.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** An active membership for (org, user), or null. */
  async findActiveMember(orgId: string, userId: string): Promise<OrgMemberRow | null> {
    const [row] = await this.db
      .select()
      .from(orgMembers)
      .where(
        and(
          eq(orgMembers.orgId, orgId),
          eq(orgMembers.userId, userId),
          isNull(orgMembers.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Any membership row for (org, user) including a soft-deleted one — used to reactivate on re-add
   *  (the unique index on (org_id, user_id) is not partial, so we reuse the row). */
  async findMemberAny(orgId: string, userId: string): Promise<OrgMemberRow | null> {
    const [row] = await this.db
      .select()
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  /** Active members of an org, newest first, keyset-paginated (CLAUDE.md §9). */
  async listMembers(orgId: string, limit: number, cursor: string | null): Promise<MemberPage> {
    const conditions: SQL[] = [eq(orgMembers.orgId, orgId), isNull(orgMembers.deletedAt)];
    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(
          lt(orgMembers.createdAt, at),
          and(eq(orgMembers.createdAt, at), lt(orgMembers.id, id!)),
        )!,
      );
    }

    const rows = await this.db
      .select()
      .from(orgMembers)
      .where(and(...conditions))
      .orderBy(desc(orgMembers.createdAt), desc(orgMembers.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  /** Soft-delete an active membership; returns the row only if THIS call removed it (else null). */
  async softDeleteMember(orgId: string, userId: string): Promise<OrgMemberRow | null> {
    const [row] = await this.db
      .update(orgMembers)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(orgMembers.orgId, orgId),
          eq(orgMembers.userId, userId),
          isNull(orgMembers.deletedAt),
        ),
      )
      .returning();
    return row ?? null;
  }

  /** Count of active admins for an org (guards the last-admin invariant). */
  async countActiveAdmins(orgId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(*)` })
      .from(orgMembers)
      .where(
        and(
          eq(orgMembers.orgId, orgId),
          eq(orgMembers.role, ORG_MEMBER_ROLE.ADMIN),
          isNull(orgMembers.deletedAt),
        ),
      );
    return Number(row?.n ?? 0);
  }

  // --- Seat subscriptions (TD §2.9) ----------------------------------------------------------------

  async createSubscriptionWithinTx(
    tx: DrizzleTx,
    input: CreateSubscriptionInput,
  ): Promise<OrgSubscriptionRow> {
    const [row] = await tx
      .insert(orgSubscriptions)
      .values({
        orgId: input.orgId,
        seats: input.seats,
        plan: input.plan,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        status: SUBSCRIPTION_STATUS.PENDING,
      })
      .returning();
    return row!;
  }

  async linkSubscriptionInvoice(subscriptionId: string, invoiceId: string): Promise<void> {
    await this.db
      .update(orgSubscriptions)
      .set({ invoiceId, updatedAt: new Date() })
      .where(eq(orgSubscriptions.id, subscriptionId));
  }

  async findSubscriptionById(subscriptionId: string): Promise<OrgSubscriptionRow | null> {
    const [row] = await this.db
      .select()
      .from(orgSubscriptions)
      .where(and(eq(orgSubscriptions.id, subscriptionId), isNull(orgSubscriptions.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Activate a subscription once its invoice is paid (idempotent — the handler may redeliver). */
  async activateSubscription(subscriptionId: string): Promise<void> {
    await this.db
      .update(orgSubscriptions)
      .set({ status: SUBSCRIPTION_STATUS.ACTIVE, updatedAt: new Date() })
      .where(eq(orgSubscriptions.id, subscriptionId));
  }

  /** The active, current seat subscription covering a user (member of an org that has one). Powers the
   *  payments seat-eligibility port. Pure B2B join — no cross-context read (§7). */
  async findActiveSubscriptionForUser(
    userId: string,
    now = new Date(),
  ): Promise<SeatCoverageRow | null> {
    const [row] = await this.db
      .select({
        orgSubscriptionId: orgSubscriptions.id,
        seats: orgSubscriptions.seats,
        periodEnd: orgSubscriptions.periodEnd,
      })
      .from(orgMembers)
      .innerJoin(orgSubscriptions, eq(orgSubscriptions.orgId, orgMembers.orgId))
      .where(
        and(
          eq(orgMembers.userId, userId),
          isNull(orgMembers.deletedAt),
          eq(orgSubscriptions.status, SUBSCRIPTION_STATUS.ACTIVE),
          isNull(orgSubscriptions.deletedAt),
          gt(orgSubscriptions.periodEnd, now),
        ),
      )
      .orderBy(asc(orgSubscriptions.createdAt))
      .limit(1);
    if (!row || !row.periodEnd) return null;
    return { orgSubscriptionId: row.orgSubscriptionId, seats: row.seats, periodEnd: row.periodEnd };
  }

  async listSubscriptionsByOrg(orgId: string): Promise<OrgSubscriptionRow[]> {
    return this.db
      .select()
      .from(orgSubscriptions)
      .where(and(eq(orgSubscriptions.orgId, orgId), isNull(orgSubscriptions.deletedAt)));
  }

  /** Active subscription ids of an org — used to release a leaving member's seats. */
  async findActiveSubscriptionIdsForOrg(orgId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: orgSubscriptions.id })
      .from(orgSubscriptions)
      .where(
        and(
          eq(orgSubscriptions.orgId, orgId),
          eq(orgSubscriptions.status, SUBSCRIPTION_STATUS.ACTIVE),
          isNull(orgSubscriptions.deletedAt),
        ),
      );
    return rows.map((r) => r.id);
  }
}
