import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, ilike, inArray, isNull, lt, or } from 'drizzle-orm';
import { decodeCursor, encodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { userRoles, users } from '../database/schema';
import { DEFAULT_ROLE } from './identity.constants';

type UserRole = (typeof userRoles.$inferInsert)['role'];

export type UserRow = typeof users.$inferSelect;

export interface UserPage {
  rows: UserRow[];
  nextCursor: string | null;
}

/** Data access for the identity context's own tables (`users`, `user_roles`). Stays within the
 *  identity context — no other context's tables are touched (CLAUDE.md §7). */
@Injectable()
export class UsersRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findByPhone(phone: string): Promise<UserRow | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.phone, phone), isNull(users.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<UserRow | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Find the user for a phone, or create one (status `active`) with the default role on first
   *  sign-in. Concurrency-safe: a racing insert is absorbed by the unique-phone conflict. */
  async findOrCreateByPhone(phone: string): Promise<UserRow> {
    const existing = await this.findByPhone(phone);
    if (existing) return existing;

    const created = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(users)
        .values({ phone, status: 'active' })
        .onConflictDoNothing({ target: users.phone })
        .returning();
      const user = inserted[0];
      if (!user) return null; // lost the race — another request created it
      await tx
        .insert(userRoles)
        .values({ userId: user.id, role: DEFAULT_ROLE })
        .onConflictDoNothing();
      return user;
    });

    return created ?? (await this.findByPhone(phone))!;
  }

  async getRoles(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), isNull(userRoles.deletedAt)));
    return rows.map((r) => r.role);
  }

  /** Grant a role (idempotent via the unique (user, role) index). Used when a user becomes a tutor.
   *  The role lands in the next-issued JWT, so the client refreshes its token to gain access. */
  async addRoleWithinTx(tx: DrizzleTx, userId: string, role: UserRole): Promise<void> {
    await tx
      .insert(userRoles)
      .values({ userId, role })
      .onConflictDoNothing({ target: [userRoles.userId, userRoles.role] });
  }

  /** Staff search: cursor page over users (newest first), optional case-insensitive text match on
   *  phone/email/display_name and optional status filter. Stays within identity (§7). */
  async listForStaff(
    query: string | null,
    status: UserRow['status'] | null,
    limit: number,
    cursor: string | null,
  ): Promise<UserPage> {
    const conditions: SQL[] = [isNull(users.deletedAt)];
    if (status) conditions.push(eq(users.status, status));
    if (query) {
      const term = `%${query}%`;
      conditions.push(
        or(ilike(users.phone, term), ilike(users.email, term), ilike(users.displayName, term))!,
      );
    }

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(users.createdAt, at), and(eq(users.createdAt, at), lt(users.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(users)
      .where(and(...conditions))
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  /** Roles for a set of users in one query → map (avoids N+1 when listing). */
  async rolesForUserIds(ids: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (ids.length === 0) return map;
    const rows = await this.db
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(and(inArray(userRoles.userId, ids), isNull(userRoles.deletedAt)));
    for (const r of rows) {
      const list = map.get(r.userId) ?? [];
      list.push(r.role);
      map.set(r.userId, list);
    }
    return map;
  }

  /** Conditional status transition (anti-race): only flips a user whose status is `from`. Returns the
   *  updated row, or null if it was not in `from` (already changed / lost a concurrent update). */
  async updateStatusWithinTx(
    tx: DrizzleTx,
    id: string,
    from: UserRow['status'],
    to: UserRow['status'],
  ): Promise<UserRow | null> {
    const [row] = await tx
      .update(users)
      .set({ status: to, updatedAt: new Date() })
      .where(and(eq(users.id, id), eq(users.status, from), isNull(users.deletedAt)))
      .returning();
    return row ?? null;
  }
}
