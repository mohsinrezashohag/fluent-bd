'use client';

import { useCallback, useEffect, useState } from 'react';
import { DataState } from '@/components/DataState';
import { Modal } from '@/components/Modal';
import { StatusBadge } from '@/components/StatusBadge';
import type { CreatePayoutRunBody, PayoutRunSummaryView, PayoutRunView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate, formatMoney } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';

/** Payout runs (Stage 12): list runs, execute a new run (money-moving — confirm + double-submit guard),
 *  drill into a run's payouts and retry failed disbursements. */
export default function PayoutsPage() {
  const [showExecute, setShowExecute] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/admin/payout-runs', { params: { query: { cursor: cursor || undefined } } })
        .then((r) => toCursorPage<PayoutRunSummaryView>(r)),
    [],
  );

  const { items, loading, error, hasMore, loadMore, reload } = useCursorList(fetcher, []);

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Payout runs</h1>
        <button type="button" className="btn btn-sm" onClick={() => setShowExecute(true)}>
          Execute payout run
        </button>
      </div>

      <div className="card" style={{ maxWidth: 'none' }}>
        <DataState
          loading={loading}
          error={error}
          empty={items.length === 0}
          emptyLabel="No payout runs yet."
        >
          <table className="table">
            <thead>
              <tr>
                <th>Run</th>
                <th>Status</th>
                <th>Scheduled</th>
                <th>Payouts</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((run) => (
                <tr key={run.id}>
                  <td className="mono">{run.id}</td>
                  <td>
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="muted">{formatDate(run.scheduledFor)}</td>
                  <td>
                    <PayoutCounts run={run} />
                  </td>
                  <td className="muted">{formatDate(run.createdAt)}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setDetailId(run.id)}
                    >
                      View
                    </button>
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

      {showExecute && (
        <ExecuteModal
          onClose={() => setShowExecute(false)}
          onDone={() => {
            setShowExecute(false);
            reload();
          }}
        />
      )}
      {detailId && <RunDetailModal runId={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

function PayoutCounts({ run }: { run: PayoutRunSummaryView }) {
  if (run.payoutCount === 0) return <span className="muted">none</span>;
  return (
    <span className="num">
      {run.sentCount} sent
      {run.failedCount > 0 && (
        <>
          , <span className="badge badge-danger">{run.failedCount} failed</span>
        </>
      )}
      {run.pendingCount > 0 && <>, {run.pendingCount} pending</>} of {run.payoutCount}
    </span>
  );
}

function ExecuteModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [tutorUserId, setTutorUserId] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PayoutRunView | null>(null);
  const [meta, setMeta] = useState<{ tutorsPaid?: number; tutorsHeld?: number } | null>(null);

  async function execute() {
    if (busy) return; // double-submit guard
    setBusy(true);
    setError(null);
    const body: CreatePayoutRunBody = {};
    if (tutorUserId.trim()) body.tutorUserId = tutorUserId.trim();
    if (scheduledFor) body.scheduledFor = new Date(scheduledFor).toISOString();

    const res = await apiClient().POST('/admin/payout-runs', { body });
    setBusy(false);
    if (res.error || !res.data) {
      setError('Could not execute the payout run. Please try again.');
      return;
    }
    setResult(res.data.data);
    setMeta((res.data.meta as { tutorsPaid?: number; tutorsHeld?: number } | undefined) ?? null);
  }

  if (result) {
    return (
      <Modal title="Payout run complete" onClose={onDone}>
        <p className="muted" style={{ marginTop: 0 }}>
          Run <span className="mono">{result.id}</span> — <StatusBadge status={result.status} />
        </p>
        <p>
          {meta?.tutorsPaid ?? 0} tutor(s) paid · {meta?.tutorsHeld ?? 0} held (missing/unapproved
          KYC).
        </p>
        {result.payouts.length === 0 ? (
          <p className="muted">No eligible accrued earnings — nothing was paid.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Tutor</th>
                <th>Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {result.payouts.map((p) => (
                <tr key={p.id}>
                  <td className="mono">{p.tutorUserId}</td>
                  <td className="num">{formatMoney(p.amountMinor, p.currency)}</td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <button type="button" className="btn" onClick={onDone} style={{ marginTop: 12 }}>
          Done
        </button>
      </Modal>
    );
  }

  return (
    <Modal title="Execute payout run" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        This pays out tutors with accrued earnings and approved KYC via the disbursement rail. Leave
        the tutor field blank to pay everyone eligible.
      </p>
      <label className="field-label" htmlFor="tutor">
        Tutor user id (optional)
      </label>
      <input
        id="tutor"
        className="field"
        value={tutorUserId}
        onChange={(e) => setTutorUserId(e.target.value)}
        placeholder="pay just one tutor"
      />
      <label className="field-label" htmlFor="sched">
        Scheduled for (optional)
      </label>
      <input
        id="sched"
        className="field"
        type="date"
        value={scheduledFor}
        onChange={(e) => setScheduledFor(e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={execute}>
        {busy ? 'Running payout…' : 'Confirm & execute'}
      </button>
    </Modal>
  );
}

function RunDetailModal({ runId, onClose }: { runId: string; onClose: () => void }) {
  const [run, setRun] = useState<PayoutRunView | null>(null);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiClient().GET('/admin/payout-runs/{id}', {
      params: { path: { id: runId } },
    });
    if (res.error || !res.data) setError(true);
    else setRun(res.data.data);
  }, [runId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function retry(payoutId: string) {
    if (retrying) return;
    setRetrying(payoutId);
    const res = await apiClient().POST('/admin/payouts/{id}/retry', {
      params: { path: { id: payoutId } },
    });
    setRetrying(null);
    if (!res.error) void load();
  }

  return (
    <Modal title="Payout run" onClose={onClose}>
      {error ? (
        <p className="error">Could not load this run.</p>
      ) : !run ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            Run <span className="mono">{run.id}</span> — <StatusBadge status={run.status} />
          </p>
          {run.payouts.length === 0 ? (
            <p className="muted">This run has no payouts.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Tutor</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Ref</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {run.payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">{p.tutorUserId}</td>
                    <td className="num">{formatMoney(p.amountMinor, p.currency)}</td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="mono">{p.providerRef ?? '—'}</td>
                    <td>
                      {p.status === 'failed' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={retrying === p.id}
                          onClick={() => retry(p.id)}
                        >
                          {retrying === p.id ? '…' : 'Retry'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Modal>
  );
}
