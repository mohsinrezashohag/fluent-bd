'use client';

import Link from 'next/link';
import { useCallback } from 'react';
import { DataState } from '@/components/DataState';
import { RequireTutor } from '@/components/RequireTutor';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';
import type { SessionView } from '@/lib/web-views';

export default function SessionsPage() {
  return (
    <RequireTutor>
      <Sessions />
    </RequireTutor>
  );
}

function Sessions() {
  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/sessions', { params: { query: { cursor: cursor || undefined } } })
        .then((r) => toCursorPage<SessionView>(r)),
    [],
  );
  const { items, loading, error, hasMore, loadMore } = useCursorList(fetcher, []);

  return (
    <div>
      <h1 className="page-title">Sessions</h1>
      <DataState
        loading={loading}
        error={error}
        empty={items.length === 0}
        emptyLabel="No sessions yet."
      >
        <div className="list">
          {items.map((s) => (
            <div className="card" key={s.id}>
              <div className="between">
                <span>{s.mode === 'audio' ? '🎤 Audio' : '📹 Video'} lesson</span>
                <StatusBadge status={s.status} />
              </div>
              <div className="muted">
                {s.startedAt ? formatDate(s.startedAt) : 'not started'}
                {s.durationSec ? ` · ${Math.round(s.durationSec / 60)} min` : ''}
              </div>
              {s.status === 'active' && (
                <Link
                  href={`/lesson/${s.id}`}
                  className="btn btn-sm"
                  style={{ display: 'inline-block', marginTop: 8 }}
                >
                  Join as host
                </Link>
              )}
            </div>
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
