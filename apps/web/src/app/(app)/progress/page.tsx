'use client';

import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api';
import type { ProgressView } from '@/lib/web-views';

/** Learner progress — streak, totals, per-track activity (works with human lessons; AI bands deferred). */
export default function ProgressPage() {
  const [data, setData] = useState<ProgressView | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    void apiClient()
      .GET('/me/progress')
      .then((r) => {
        if (r.error || !r.data) setError(true);
        else setData(r.data.data);
      });
  }, []);

  if (error) return <p className="error">Could not load your progress.</p>;
  if (!data) return <p className="muted">Loading…</p>;

  return (
    <div>
      <h1 className="page-title">Your progress</h1>
      <div className="stat-grid">
        <Stat
          label="Current streak"
          value={`${data.streak.current} day${data.streak.current === 1 ? '' : 's'}`}
        />
        <Stat label="Lessons" value={String(data.totals.lessons)} />
        <Stat label="Minutes" value={String(data.totals.minutes)} />
      </div>
      {data.streak.lastActiveOn && (
        <p className="muted" style={{ marginTop: 8 }}>
          Last active {data.streak.lastActiveOn}
        </p>
      )}

      {data.tracks.length > 0 && (
        <>
          <h2 className="section-title">By track</h2>
          <div className="list">
            {data.tracks.map((t) => (
              <div className="card" key={t.trackId}>
                <div className="between">
                  <span className="mono">{t.trackId}</span>
                  <span className="muted">
                    {t.lessons} lessons · {t.minutes} min
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value num">{value}</div>
    </div>
  );
}
