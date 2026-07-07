'use client';

import { useCallback, useEffect, useState } from 'react';
import { DataState } from '@/components/DataState';
import { RequireTutor } from '@/components/RequireTutor';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate, formatMoney } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';
import type { Earning, EarningsSummary, TutorPayout } from '@/lib/web-views';

const STATUSES = ['all', 'accrued', 'paid', 'held'] as const;
type StatusFilter = (typeof STATUSES)[number];

export default function EarningsPage() {
  return (
    <RequireTutor>
      <Earnings />
    </RequireTutor>
  );
}

function Earnings() {
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  useEffect(() => {
    void apiClient()
      .GET('/tutor/me/earnings/summary')
      .then((r) => {
        if (r.data) setSummary(r.data.data);
      });
  }, []);

  const earningsFetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/tutor/me/earnings', {
          params: {
            query: {
              status: statusFilter === 'all' ? undefined : statusFilter,
              cursor: cursor || undefined,
            },
          },
        })
        .then((r) => toCursorPage<Earning>(r)),
    [statusFilter],
  );
  const earnings = useCursorList(earningsFetcher, [statusFilter]);

  const payoutsFetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/tutor/me/payouts', { params: { query: { cursor: cursor || undefined } } })
        .then((r) => toCursorPage<TutorPayout>(r)),
    [],
  );
  const payouts = useCursorList(payoutsFetcher, []);

  return (
    <div>
      <h1 className="page-title">Earnings</h1>

      {summary && (
        <div className="stat-grid">
          <div className="stat">
            <div className="stat-label">Accrued</div>
            <div className="stat-value num">
              {formatMoney(summary.accruedNetMinor, summary.currency)}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Paid</div>
            <div className="stat-value num">
              {formatMoney(summary.paidNetMinor, summary.currency)}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Held</div>
            <div className="stat-value num">
              {formatMoney(summary.heldNetMinor, summary.currency)}
            </div>
          </div>
        </div>
      )}

      <h2 className="section-title">Earnings</h2>
      <div className="toolbar">
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            className={`chip ${statusFilter === s ? 'chip-active' : ''}`}
            onClick={() => setStatusFilter(s)}
          >
            {s}
          </button>
        ))}
      </div>
      <DataState
        loading={earnings.loading}
        error={earnings.error}
        empty={earnings.items.length === 0}
        emptyLabel="No earnings yet."
      >
        <div className="list">
          {earnings.items.map((e) => (
            <div className="card" key={e.id}>
              <div className="between">
                <span className="num">{formatMoney(e.netMinor, e.currency)}</span>
                <StatusBadge status={e.status} />
              </div>
              <div className="muted">
                {e.minutes} min · {formatDate(e.createdAt)}
              </div>
            </div>
          ))}
        </div>
        {earnings.hasMore && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginTop: 12 }}
            disabled={earnings.loading}
            onClick={earnings.loadMore}
          >
            {earnings.loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </DataState>

      <h2 className="section-title">Payout history</h2>
      <DataState
        loading={payouts.loading}
        error={payouts.error}
        empty={payouts.items.length === 0}
        emptyLabel="No payouts yet."
      >
        <div className="list">
          {payouts.items.map((p) => (
            <div className="card" key={p.id}>
              <div className="between">
                <span className="num">{formatMoney(p.amountMinor, p.currency)}</span>
                <StatusBadge status={p.status} />
              </div>
              <div className="muted">
                {p.method} · {p.processedAt ? formatDate(p.processedAt) : formatDate(p.createdAt)}
              </div>
            </div>
          ))}
        </div>
        {payouts.hasMore && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginTop: 12 }}
            disabled={payouts.loading}
            onClick={payouts.loadMore}
          >
            {payouts.loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </DataState>
    </div>
  );
}
