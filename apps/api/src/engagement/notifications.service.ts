import { Injectable, NotFoundException } from '@nestjs/common';
import {
  NotificationsRepository,
  READ_STATUS,
  type NotificationRow,
} from './notifications.repository';

export interface NotificationView {
  id: string;
  channel: string;
  template: string;
  payload: unknown;
  status: string;
  read: boolean;
  createdAt: string;
}

export interface NotificationListResult {
  notifications: NotificationView[];
  nextCursor: string | null;
}

/** The user-facing notifications read surface (engagement, TD §2.10). Read-only over what the outbox
 *  handlers write; owner-scoped by the authenticated user id (CLAUDE.md §9/§10). */
@Injectable()
export class NotificationsService {
  constructor(private readonly notifications: NotificationsRepository) {}

  async list(
    userId: string,
    unreadOnly: boolean,
    limit: number,
    cursor: string | null,
  ): Promise<NotificationListResult> {
    const page = await this.notifications.listByUser(userId, unreadOnly, limit, cursor);
    return { notifications: page.rows.map(toView), nextCursor: page.nextCursor };
  }

  async markRead(userId: string, id: string, read: boolean): Promise<NotificationView> {
    const row = await this.notifications.markReadForOwner(id, userId, read);
    if (!row) {
      // Not the user's notification (or it doesn't exist) — 404, never leaking another user's row.
      throw new NotFoundException({
        code: 'notification_not_found',
        message: 'Notification not found.',
      });
    }
    return toView(row);
  }
}

function toView(row: NotificationRow): NotificationView {
  return {
    id: row.id,
    channel: row.channel,
    template: row.template,
    payload: row.payload,
    status: row.status,
    read: row.status === READ_STATUS,
    createdAt: row.createdAt.toISOString(),
  };
}
