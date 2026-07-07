'use client';

import { type FormEvent, useCallback, useState } from 'react';
import { DataState } from '@/components/DataState';
import type { AuditLogView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';

interface AuditFilters {
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
}

const EMPTY: AuditFilters = { actor: '', action: '', targetType: '', targetId: '' };

/** Read-only audit view (Stage 11): what staff did, filterable by actor / action / target. */
export default function AuditPage() {
  const [inputs, setInputs] = useState<AuditFilters>(EMPTY);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY);

  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/admin/audit-logs', {
          params: {
            query: {
              actor: filters.actor || undefined,
              action: filters.action || undefined,
              targetType: filters.targetType || undefined,
              targetId: filters.targetId || undefined,
              cursor: cursor || undefined,
            },
          },
        })
        .then((r) => toCursorPage<AuditLogView>(r)),
    [filters],
  );

  const { items, loading, error, hasMore, loadMore } = useCursorList(fetcher, [filters]);

  function apply(e: FormEvent) {
    e.preventDefault();
    setFilters({
      actor: inputs.actor.trim(),
      action: inputs.action.trim(),
      targetType: inputs.targetType.trim(),
      targetId: inputs.targetId.trim(),
    });
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Audit log</h1>
      </div>

      <form className="toolbar" onSubmit={apply}>
        <input
          className="field"
          placeholder="Actor user id"
          value={inputs.actor}
          onChange={(e) => setInputs((s) => ({ ...s, actor: e.target.value }))}
        />
        <input
          className="field"
          placeholder="Action (e.g. user.suspended)"
          value={inputs.action}
          onChange={(e) => setInputs((s) => ({ ...s, action: e.target.value }))}
        />
        <input
          className="field"
          placeholder="Target type"
          value={inputs.targetType}
          onChange={(e) => setInputs((s) => ({ ...s, targetType: e.target.value }))}
        />
        <input
          className="field"
          placeholder="Target id"
          value={inputs.targetId}
          onChange={(e) => setInputs((s) => ({ ...s, targetId: e.target.value }))}
        />
        <button type="submit" className="btn btn-sm">
          Apply
        </button>
      </form>

      <div className="card" style={{ maxWidth: 'none' }}>
        <DataState
          loading={loading}
          error={error}
          empty={items.length === 0}
          emptyLabel="No audit entries."
        >
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Action</th>
                <th>Actor</th>
                <th>Target</th>
                <th>Change</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => (
                <tr key={entry.id}>
                  <td className="muted">{formatDate(entry.createdAt)}</td>
                  <td>{entry.action}</td>
                  <td className="mono">{entry.actorUserId ?? '—'}</td>
                  <td>
                    <span className="badge badge-muted">{entry.targetType}</span>{' '}
                    <span className="mono">{entry.targetId ?? '—'}</span>
                  </td>
                  <td>
                    <pre className="code-block">{formatChange(entry.before, entry.after)}</pre>
                  </td>
                  <td className="mono">{entry.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {hasMore && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginTop: 16 }}
              disabled={loading}
              onClick={loadMore}
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </DataState>
      </div>
    </div>
  );
}

function formatChange(before: Record<string, unknown>, after: Record<string, unknown>): string {
  return `${JSON.stringify(before ?? {})}\n→ ${JSON.stringify(after ?? {})}`;
}
