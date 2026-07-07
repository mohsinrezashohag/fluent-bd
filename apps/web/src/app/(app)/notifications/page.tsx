'use client';

import { useCallback, useState } from 'react';
import { DataState } from '@/components/DataState';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';
import type { NotificationView } from '@/lib/web-views';

/** Notifications — list (with an unread filter) + mark-read. */
export default function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);

  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/me/notifications', {
          params: {
            query: { unread: unreadOnly ? 'true' : undefined, cursor: cursor || undefined },
          },
        })
        .then((r) => toCursorPage<NotificationView>(r)),
    [unreadOnly],
  );
  const { items, loading, error, hasMore, loadMore, reload } = useCursorList(fetcher, [unreadOnly]);

  async function markRead(n: NotificationView) {
    if (n.read) return;
    await apiClient().PATCH('/me/notifications/{id}', {
      params: { path: { id: n.id } },
      body: { read: true },
    });
    reload();
  }

  return (
    <div>
      <div className="between">
        <h1 className="page-title" style={{ margin: 0 }}>
          Notifications
        </h1>
        <label className="chip">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />
          Unread only
        </label>
      </div>

      <DataState
        loading={loading}
        error={error}
        empty={items.length === 0}
        emptyLabel="You're all caught up."
      >
        <div className="list" style={{ marginTop: 12 }}>
          {items.map((n) => (
            <button
              type="button"
              key={n.id}
              className="card"
              style={{ width: '100%', textAlign: 'left', cursor: n.read ? 'default' : 'pointer' }}
              onClick={() => void markRead(n)}
            >
              <div className="between">
                <strong>{n.template}</strong>
                {!n.read && <span className="badge badge-warn">new</span>}
              </div>
              <div className="muted">
                {n.channel} · {formatDate(n.createdAt)}
              </div>
            </button>
          ))}
        </div>
        {hasMore && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginTop: 12 }}
            disabled={loading}
            onClick={loadMore}
          >
            {loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </DataState>
    </div>
  );
}
