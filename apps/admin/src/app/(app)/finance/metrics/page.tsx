'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { MetricsView } from '@/lib/admin-views';
import { apiClient } from '@/lib/api';
import { errorCode } from '@/lib/api-error';
import { formatMoney, formatPercent } from '@/lib/format';

/** Metrics (Stage 12): KPI summary over a date window. Cost-per-lesson is a labeled placeholder. */
export default function MetricsPage() {
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [range, setRange] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [data, setData] = useState<MetricsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiClient().GET('/admin/metrics', {
      params: { query: { from: range.from || undefined, to: range.to || undefined } },
    });
    setLoading(false);
    const failure: unknown = res.error; // captured before narrowing; the error body lands here at runtime
    if (failure || !res.data) {
      const code = errorCode(failure);
      setError(
        code === 'invalid_range'
          ? '`from` must be on or before `to`.'
          : code === 'invalid_date'
            ? 'Dates must be in YYYY-MM-DD format.'
            : 'Failed to load metrics.',
      );
      setData(null);
      return;
    }
    setData(res.data.data);
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  function apply(e: FormEvent) {
    e.preventDefault();
    setRange({ from: fromInput, to: toInput });
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1 style={{ margin: 0 }}>Metrics</h1>
      </div>

      <form className="toolbar" onSubmit={apply}>
        <label className="field-label" style={{ margin: 0 }}>
          From{' '}
          <input
            className="field"
            type="date"
            value={fromInput}
            onChange={(e) => setFromInput(e.target.value)}
          />
        </label>
        <label className="field-label" style={{ margin: 0 }}>
          To{' '}
          <input
            className="field"
            type="date"
            value={toInput}
            onChange={(e) => setToInput(e.target.value)}
          />
        </label>
        <button type="submit" className="btn btn-sm">
          Apply
        </button>
      </form>

      {error && <p className="error">{error}</p>}
      {loading && !data && <p className="muted">Loading…</p>}

      {data && (
        <>
          <p className="muted">
            Window: {data.period.from} → {data.period.to} (blank inputs default to the trailing 30
            days).
          </p>
          <div className="stat-grid">
            <Stat label="Active learners" value={String(data.learners.active ?? 0)} />
            <Stat label="Completed lessons" value={String(data.lessons.completed ?? 0)} />
            <Stat
              label="ARPU"
              value={formatMoney(data.arpuMinor, data.revenue.currency)}
              sub="per active learner"
            />
            <Stat
              label="Gross collected"
              value={formatMoney(data.revenue.grossCollectedMinor, data.revenue.currency)}
              sub="ARPU raw component"
            />
            <Stat
              label="Platform revenue"
              value={formatMoney(data.revenue.platformRevenueMinor, data.revenue.currency)}
              sub="recognised in window"
            />
            <Stat label="Tutors verified" value={String(data.tutors.verified)} />
            <Stat label="Tutors active" value={String(data.tutors.active)} />
            <Stat
              label="Utilisation"
              value={formatPercent(data.tutors.utilisation)}
              sub="active / verified"
            />
            <Stat
              label="Cost per lesson"
              value={
                data.costPerLessonPlaceholder
                  ? '—'
                  : formatMoney(data.costPerLessonMinor, data.revenue.currency)
              }
              sub={
                data.costPerLessonPlaceholder
                  ? 'estimate · Stage 2 placeholder (no AI/media cost telemetry yet)'
                  : undefined
              }
            />
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value num">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
