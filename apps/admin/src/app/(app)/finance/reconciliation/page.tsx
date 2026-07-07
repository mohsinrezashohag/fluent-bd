'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ReconciliationView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { errorCode } from '@/lib/api-error';
import { formatMoney } from '@/lib/format';

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Reconciliation (Stage 12): gateway settlements vs ledger top-ups for a UTC day, plus discrepancies. */
export default function ReconciliationPage() {
  const [dateInput, setDateInput] = useState(todayUtc());
  const [date, setDate] = useState(todayUtc());
  const [data, setData] = useState<ReconciliationView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiClient().GET('/admin/finance/reconciliation', {
      params: { query: { date } },
    });
    setLoading(false);
    const failure: unknown = res.error; // captured before narrowing; the error body lands here at runtime
    if (failure || !res.data) {
      setError(
        errorCode(failure) === 'invalid_date'
          ? 'That date is not valid — use YYYY-MM-DD.'
          : 'Failed to load reconciliation.',
      );
      setData(null);
      return;
    }
    setData(res.data.data);
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Reconciliation</h1>
      </div>

      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setDate(dateInput);
        }}
      >
        <input
          className="field"
          type="date"
          value={dateInput}
          onChange={(e) => setDateInput(e.target.value)}
        />
        <button type="submit" className="btn btn-sm">
          Load
        </button>
      </form>

      {error && <p className="error">{error}</p>}
      {loading && !data && <p className="muted">Loading…</p>}

      {data && (
        <>
          <p className="muted">Gateway settlements vs ledger top-ups for {data.date} (UTC).</p>

          {data.currencies.length === 0 ? (
            <div className="card" style={{ maxWidth: 'none' }}>
              <p className="muted">No settlement or top-up activity on this day.</p>
            </div>
          ) : (
            <div className="stat-grid">
              {data.currencies.map((c) => (
                <div className="stat" key={c.currency}>
                  <div className="stat-label">
                    {c.currency}{' '}
                    <span className={`badge ${c.reconciled ? 'badge-ok' : 'badge-danger'}`}>
                      {c.reconciled ? 'reconciled' : 'discrepancy'}
                    </span>
                  </div>
                  <div className="stat-sub" style={{ marginTop: 8, lineHeight: 1.8 }}>
                    Gateway: {c.gateway.paidCount} paid ·{' '}
                    <span className="num">{formatMoney(c.gateway.paidMinor, c.currency)}</span>
                    <br />
                    Ledger: {c.ledger.topupCount} top-ups ·{' '}
                    <span className="num">{formatMoney(c.ledger.topupMinor, c.currency)}</span>
                    <br />
                    Discrepancy:{' '}
                    <span className="num">{formatMoney(c.discrepancyMinor, c.currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card" style={{ maxWidth: 'none' }}>
            <h2 style={{ marginTop: 0, fontSize: 16 }}>Discrepancy detail</h2>
            {data.discrepancies.length === 0 ? (
              <p className="muted">
                No discrepancies — gateway settlements and ledger top-ups match.
              </p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Reference</th>
                    <th>Amount</th>
                    <th>Currency</th>
                  </tr>
                </thead>
                <tbody>
                  {data.discrepancies.map((d, i) => (
                    <tr key={`${d.kind}-${d.paymentTransactionId ?? d.txnGroupId ?? i}`}>
                      <td>
                        <span className="badge badge-danger">{d.kind}</span>
                      </td>
                      <td className="mono">{d.paymentTransactionId ?? d.txnGroupId ?? '—'}</td>
                      <td className="num">{formatMoney(d.amountMinor, d.currency)}</td>
                      <td>{d.currency}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
