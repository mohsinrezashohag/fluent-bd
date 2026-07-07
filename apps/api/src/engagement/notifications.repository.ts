import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, ne, or, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { notifications } from '../database/schema';
import { decodeCursor, encodeCursor } from '../common/cursor';

export type NotificationRow = typeof notifications.$inferSelect;
export const READ_STATUS = 'read';
const UNREAD_STATUS = 'queued';

export interface NotificationPage {
  rows: NotificationRow[];
  nextCursor: string | null;
}

/** Read access to `notifications` (engagement context). The relay handlers own the writes; this is the
 *  user-facing read surface (§7). "read" is modelled by `status='read'` (no migration). */
@Injectable()
export class NotificationsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A user's notifications, newest first, keyset-paginated; `unreadOnly` excludes read ones. */
  async listByUser(
    userId: string,
    unreadOnly: boolean,
    limit: number,
    cursor: string | null,
  ): Promise<NotificationPage> {
    const conditions: SQL[] = [eq(notifications.userId, userId), isNull(notifications.deletedAt)];
    if (unreadOnly) conditions.push(ne(notifications.status, READ_STATUS));

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(
          lt(notifications.createdAt, at),
          and(eq(notifications.createdAt, at), lt(notifications.id, id!)),
        )!,
      );
    }

    const rows = await this.db
      .select()
      .from(notifications)
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }

  /** Mark read/unread — only for the owner. Returns the updated row, or null if it isn't the user's
   *  (or doesn't exist), so callers surface a 404 without leaking another user's notification. */
  async markReadForOwner(
    id: string,
    userId: string,
    read: boolean,
  ): Promise<NotificationRow | null> {
    const [row] = await this.db
      .update(notifications)
      .set({ status: read ? READ_STATUS : UNREAD_STATUS, updatedAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning();
    return row ?? null;
  }
}
