'use client';

import { useEffect, useState } from 'react';
import { DataState } from '@/components/DataState';
import type { LedgerAccountsView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { formatMoney } from '@/lib/format';

/** Ledger accounts (Stage 12): per-account balances + the per-currency nets-to-zero integrity check. */
export default function LedgerAccountsPage() {
  const [data, setData] = useState<LedgerAccountsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    void apiClient()
      .GET('/admin/finance/ledger-accounts')
      .then((res) => {
        setLoading(false);
        if (res.error || !res.data) {
          setError(true);
          return;
        }
        setData(res.data.data);
      });
  }, []);

  const breach = data?.integrity.some((i) => !i.balanced) ?? false;

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Ledger accounts</h1>
      </div>

      <DataState loading={loading} error={error} empty={!data}>
        {data && (
          <>
            {breach ? (
              <div className="flag-danger">
                <strong>Ledger does NOT net to zero.</strong> A currency below is unbalanced — the
                double-entry invariant (§6.1) is breached. Investigate before running any payout.
              </div>
            ) : (
              <div className="flag-ok">All currencies net to zero — the ledger is balanced.</div>
            )}

            <div className="stat-grid">
              {data.integrity.map((i) => (
                <div className="stat" key={i.currency}>
                  <div className="stat-label">{i.currency} integrity</div>
                  <div className="stat-value num">{formatMoney(i.sumMinor, i.currency)}</div>
                  <div className="stat-sub">
                    {i.balanced ? 'balanced (nets to 0)' : 'UNBALANCED — investigate'}
                  </div>
                </div>
              ))}
            </div>

            <div className="card" style={{ maxWidth: 'none' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Kind</th>
                    <th>Currency</th>
                    <th>Balance</th>
                    <th>Entries</th>
                  </tr>
                </thead>
                <tbody>
                  {data.accounts.map((a) => (
                    <tr key={`${a.code}-${a.currency ?? 'none'}`}>
                      <td className="mono">{a.code}</td>
                      <td>{a.kind}</td>
                      <td>{a.currency ?? '—'}</td>
                      <td className="num">{formatMoney(a.balanceMinor, a.currency)}</td>
                      <td className="num">{a.entryCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </DataState>
    </div>
  );
}
