'use client';

import { useCallback, useState } from 'react';
import { DataState } from '@/components/DataState';
import { Modal } from '@/components/Modal';
import { StatusBadge } from '@/components/StatusBadge';
import type { ReportView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';

const STATUSES = ['open', 'actioned', 'dismissed'] as const;
type ReportStatus = (typeof STATUSES)[number];

/** Moderation queue (Stage 11): list reports by status and resolve (actioned/dismissed) with a note. */
export default function ModerationPage() {
  const [status, setStatus] = useState<ReportStatus>('open');
  const [selected, setSelected] = useState<ReportView | null>(null);

  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/admin/moderation/reports', {
          params: { query: { status, cursor: cursor || undefined } },
        })
        .then((r) => toCursorPage<ReportView>(r)),
    [status],
  );

  const { items, loading, error, hasMore, loadMore, reload } = useCursorList(fetcher, [status]);

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Moderation queue</h1>
      </div>

      <div className="tabs">
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            className={`tab ${status === s ? 'tab-active' : ''}`}
            onClick={() => setStatus(s)}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="card" style={{ maxWidth: 'none' }}>
        <DataState
          loading={loading}
          error={error}
          empty={items.length === 0}
          emptyLabel={`No ${status} reports.`}
        >
          <table className="table">
            <thead>
              <tr>
                <th>Filed</th>
                <th>Target</th>
                <th>Reason</th>
                <th>Reporter</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td className="muted">{formatDate(r.createdAt)}</td>
                  <td>
                    <span className="badge badge-muted">{r.targetType}</span>{' '}
                    <span className="mono">{r.targetId}</span>
                  </td>
                  <td>{r.reason}</td>
                  <td className="mono">{r.reporterUserId}</td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td>
                    {r.status === 'open' ? (
                      <button type="button" className="btn btn-sm" onClick={() => setSelected(r)}>
                        Resolve
                      </button>
                    ) : (
                      <span className="muted">—</span>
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

      {selected && (
        <ResolveModal
          report={selected}
          onClose={() => setSelected(null)}
          onDone={() => {
            setSelected(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function ResolveModal({
  report,
  onClose,
  onDone,
}: {
  report: ReportView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [action, setAction] = useState<'actioned' | 'dismissed'>('actioned');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (note.trim().length < 3) {
      setError('Please add a note (at least 3 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await apiClient().POST('/admin/moderation/reports/{id}/resolve', {
      params: { path: { id: report.id } },
      body: { action, note: note.trim() },
    });
    setBusy(false);
    if (err) {
      setError('Could not resolve the report. Please try again.');
      return;
    }
    onDone();
  }

  return (
    <Modal title="Resolve report" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        {report.targetType} · <span className="mono">{report.targetId}</span>
      </p>
      <p>{report.reason}</p>

      <span className="field-label">Resolution</span>
      <div className="tabs">
        <button
          type="button"
          className={`tab ${action === 'actioned' ? 'tab-active' : ''}`}
          onClick={() => setAction('actioned')}
        >
          Actioned
        </button>
        <button
          type="button"
          className={`tab ${action === 'dismissed' ? 'tab-active' : ''}`}
          onClick={() => setAction('dismissed')}
        >
          Dismissed
        </button>
      </div>

      <label className="field-label" htmlFor="note">
        Note (required)
      </label>
      <textarea
        id="note"
        className="field"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={submit}>
        {busy ? 'Saving…' : 'Resolve'}
      </button>
    </Modal>
  );
}
