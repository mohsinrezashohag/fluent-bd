'use client';

import { useCallback, useEffect, useState } from 'react';
import { DataState } from '@/components/DataState';
import { Modal } from '@/components/Modal';
import { StatusBadge } from '@/components/StatusBadge';
import type { VerificationView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { type DecisionDraft, decisionError, toDecisionBody } from '@/lib/vetting';

const DECISIONS = ['pending', 'approved', 'rejected'] as const;
type DecisionFilter = (typeof DECISIONS)[number];

/** Tutor vetting (Stage 11). Lists tutor verifications by decision and lets staff approve/reject a
 *  pending submission. Renders only what the verification endpoint returns — no discovery lookup. */
export default function TutorVettingPage() {
  const [filter, setFilter] = useState<DecisionFilter>('pending');
  const [items, setItems] = useState<VerificationView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<VerificationView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    const { data, error: err } = await apiClient().GET('/admin/tutor-verifications', {
      params: { query: { decision: filter } },
    });
    if (err || !data) {
      setError(true);
      setItems([]);
    } else {
      setItems(data.data);
    }
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Tutor vetting</h1>
      </div>

      <div className="tabs">
        {DECISIONS.map((d) => (
          <button
            key={d}
            type="button"
            className={`tab ${filter === d ? 'tab-active' : ''}`}
            onClick={() => setFilter(d)}
          >
            {d}
          </button>
        ))}
      </div>

      <div className="card" style={{ maxWidth: 'none' }}>
        <DataState
          loading={loading}
          error={error}
          empty={items.length === 0}
          emptyLabel={`No ${filter} verifications.`}
        >
          <table className="table">
            <thead>
              <tr>
                <th>Tutor</th>
                <th>Kind</th>
                <th>Evidence</th>
                <th>Decision</th>
                <th>Notes</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((v) => (
                <tr key={v.id}>
                  <td className="mono">{v.tutorUserId}</td>
                  <td>{v.kind}</td>
                  <td>
                    {v.evidenceUrl ? (
                      <a href={v.evidenceUrl} target="_blank" rel="noreferrer">
                        View evidence
                      </a>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <StatusBadge status={v.decision} />
                  </td>
                  <td className="muted">{v.notes ?? '—'}</td>
                  <td>
                    {v.decision === 'pending' ? (
                      <button type="button" className="btn btn-sm" onClick={() => setSelected(v)}>
                        Review
                      </button>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataState>
      </div>

      {selected && (
        <DecisionModal
          verification={selected}
          onClose={() => setSelected(null)}
          onDone={() => {
            setSelected(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function DecisionModal({
  verification,
  onClose,
  onDone,
}: {
  verification: VerificationView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState<DecisionDraft>({
    decision: 'approved',
    verifiedBand: '',
    kidsApproved: false,
    notes: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const validation = decisionError(draft);
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await apiClient().POST('/admin/tutor-verifications/{id}/decision', {
      params: { path: { id: verification.id } },
      body: toDecisionBody(draft),
    });
    setBusy(false);
    if (err) {
      setError('Could not record the decision. Please try again.');
      return;
    }
    onDone();
  }

  return (
    <Modal title="Review verification" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        Tutor <span className="mono">{verification.tutorUserId}</span> · {verification.kind}
      </p>
      {verification.evidenceUrl && (
        <p>
          <a href={verification.evidenceUrl} target="_blank" rel="noreferrer">
            Open submitted evidence
          </a>
        </p>
      )}

      <span className="field-label">Decision</span>
      <div className="tabs">
        <button
          type="button"
          className={`tab ${draft.decision === 'approved' ? 'tab-active' : ''}`}
          onClick={() => setDraft((d) => ({ ...d, decision: 'approved' }))}
        >
          Approve
        </button>
        <button
          type="button"
          className={`tab ${draft.decision === 'rejected' ? 'tab-active' : ''}`}
          onClick={() => setDraft((d) => ({ ...d, decision: 'rejected' }))}
        >
          Reject
        </button>
      </div>

      {draft.decision === 'approved' && (
        <>
          <label className="field-label" htmlFor="band">
            Verified IELTS band (0–9, required)
          </label>
          <input
            id="band"
            className="field"
            type="number"
            min={0}
            max={9}
            step={0.5}
            value={draft.verifiedBand}
            onChange={(e) => setDraft((d) => ({ ...d, verifiedBand: e.target.value }))}
            placeholder="e.g. 7.5"
          />
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={draft.kidsApproved}
              onChange={(e) => setDraft((d) => ({ ...d, kidsApproved: e.target.checked }))}
            />
            Approved to teach the Kids track
          </label>
        </>
      )}

      <label className="field-label" htmlFor="notes">
        Notes (optional)
      </label>
      <textarea
        id="notes"
        className="field"
        value={draft.notes}
        onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
      />

      {error && <p className="error">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={submit}>
        {busy ? 'Saving…' : `Confirm ${draft.decision === 'approved' ? 'approval' : 'rejection'}`}
      </button>
    </Modal>
  );
}
