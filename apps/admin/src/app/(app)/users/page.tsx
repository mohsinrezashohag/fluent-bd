'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { DataState } from '@/components/DataState';
import { Modal } from '@/components/Modal';
import { StatusBadge } from '@/components/StatusBadge';
import type { AdminUserView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { useCursorList } from '@/lib/use-cursor-list';

/** User/tutor management (Stage 11): search, view, suspend/reinstate. */
export default function UsersPage() {
  // Inputs are separate from the committed filters so typing doesn't refetch on every keystroke.
  const [queryInput, setQueryInput] = useState('');
  const [statusInput, setStatusInput] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState<AdminUserView | null>(null);
  const [action, setAction] = useState<{
    user: AdminUserView;
    kind: 'suspend' | 'reinstate';
  } | null>(null);

  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/admin/users', {
          params: {
            query: {
              query: query || undefined,
              status: status || undefined,
              cursor: cursor || undefined,
            },
          },
        })
        .then((r) => toCursorPage<AdminUserView>(r)),
    [query, status],
  );

  const { items, loading, error, hasMore, loadMore, reload } = useCursorList(fetcher, [
    query,
    status,
  ]);

  function applyFilters(e: FormEvent) {
    e.preventDefault();
    setQuery(queryInput.trim());
    setStatus(statusInput);
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Users</h1>
      </div>

      <form className="toolbar" onSubmit={applyFilters}>
        <input
          className="field"
          placeholder="Search phone, email, or name"
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
        />
        <select
          className="field"
          value={statusInput}
          onChange={(e) => setStatusInput(e.target.value)}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
        <button type="submit" className="btn btn-sm">
          Search
        </button>
      </form>

      <div className="card" style={{ maxWidth: 'none' }}>
        <DataState
          loading={loading}
          error={error}
          empty={items.length === 0}
          emptyLabel="No users match."
        >
          <table className="table">
            <thead>
              <tr>
                <th>Phone</th>
                <th>Name</th>
                <th>Status</th>
                <th>Roles</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((u) => (
                <tr key={u.id}>
                  <td className="mono">{u.phone}</td>
                  <td>{u.displayName ?? <span className="muted">—</span>}</td>
                  <td>
                    <StatusBadge status={u.status} />
                  </td>
                  <td className="muted">{u.roles.join(', ') || '—'}</td>
                  <td className="row-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setDetail(u)}
                    >
                      Details
                    </button>
                    {u.status === 'active' && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setAction({ user: u, kind: 'suspend' })}
                      >
                        Suspend
                      </button>
                    )}
                    {u.status === 'suspended' && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAction({ user: u, kind: 'reinstate' })}
                      >
                        Reinstate
                      </button>
                    )}
                  </td>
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

      {detail && <UserDetailModal userId={detail.id} onClose={() => setDetail(null)} />}
      {action && (
        <StatusActionModal
          user={action.user}
          kind={action.kind}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function UserDetailModal({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [user, setUser] = useState<AdminUserView | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    void apiClient()
      .GET('/admin/users/{id}', { params: { path: { id: userId } } })
      .then((r) => {
        if (r.error || !r.data) setError(true);
        else setUser(r.data.data);
      });
  }, [userId]);

  return (
    <Modal title="User details" onClose={onClose}>
      {error ? (
        <p className="error">Could not load this user.</p>
      ) : !user ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="detail">
          <DetailRow label="ID" value={user.id} mono />
          <DetailRow label="Phone" value={user.phone} mono />
          <DetailRow label="Email" value={user.email ?? '—'} />
          <DetailRow label="Name" value={user.displayName ?? '—'} />
          <DetailRow label="Status" value={user.status} />
          <DetailRow label="Roles" value={user.roles.join(', ') || '—'} />
          <DetailRow label="Created" value={user.createdAt} />
        </div>
      )}
    </Modal>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="detail-row">
      <span className="muted">{label}</span>
      <span className={mono ? 'mono' : undefined}>{value}</span>
    </div>
  );
}

function StatusActionModal({
  user,
  kind,
  onClose,
  onDone,
}: {
  user: AdminUserView;
  kind: 'suspend' | 'reinstate';
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (kind === 'suspend' && text.trim().length < 3) {
      setError('Please give a reason (at least 3 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    const res =
      kind === 'suspend'
        ? await apiClient().POST('/admin/users/{id}/suspend', {
            params: { path: { id: user.id } },
            body: { reason: text.trim() },
          })
        : await apiClient().POST('/admin/users/{id}/reinstate', {
            params: { path: { id: user.id } },
            body: text.trim() ? { note: text.trim() } : {},
          });
    setBusy(false);
    if (res.error) {
      setError('Could not complete the action. Please try again.');
      return;
    }
    onDone();
  }

  return (
    <Modal title={kind === 'suspend' ? 'Suspend user' : 'Reinstate user'} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        {user.phone}
        {user.displayName ? ` · ${user.displayName}` : ''}
      </p>
      <label className="field-label" htmlFor="reason">
        {kind === 'suspend' ? 'Reason (required)' : 'Note (optional)'}
      </label>
      <textarea
        id="reason"
        className="field"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      <button
        type="button"
        className={`btn ${kind === 'suspend' ? 'btn-danger' : ''}`}
        disabled={busy}
        onClick={submit}
      >
        {busy ? 'Working…' : kind === 'suspend' ? 'Suspend account' : 'Reinstate account'}
      </button>
    </Modal>
  );
}
