'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RequireTutor } from '@/components/RequireTutor';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import type { EarningsSummary, OwnKyc, TutorProfile } from '@/lib/web-views';

export default function DashboardPage() {
  return (
    <RequireTutor>
      <Dashboard />
    </RequireTutor>
  );
}

function Dashboard() {
  const [profile, setProfile] = useState<TutorProfile | null>(null);
  const [kyc, setKyc] = useState<OwnKyc | null>(null);
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [online, setOnline] = useState(false);
  const [toggling, setToggling] = useState(false);

  useEffect(() => {
    void apiClient()
      .GET('/tutor/me')
      .then((r) => {
        if (r.data) setProfile(r.data.data);
      });
    void apiClient()
      .GET('/me/kyc')
      .then((r) => {
        if (r.data) setKyc(r.data.data);
      });
    void apiClient()
      .GET('/tutor/me/earnings/summary')
      .then((r) => {
        if (r.data) setSummary(r.data.data);
      });
    void apiClient()
      .GET('/tutor/me/availability')
      .then((r) => {
        if (r.data) setOnline(r.data.data.onlineNow);
      });
  }, []);

  async function toggleOnline() {
    if (toggling) return;
    const next = !online;
    setToggling(true);
    setOnline(next);
    const r = await apiClient().PUT('/tutor/me/presence', { body: { online: next } });
    setToggling(false);
    if (r.data) setOnline(r.data.data.online);
  }

  return (
    <div>
      <h1 className="page-title">Tutor home</h1>

      <div className="card">
        <div className="between">
          <strong>Profile</strong>
          {profile ? <StatusBadge status={profile.status} /> : <span className="muted">…</span>}
        </div>
        <p className="muted">
          {profile?.status === 'verified'
            ? "You're verified and discoverable to learners."
            : 'Pending staff review — submit verification evidence to get verified.'}
        </p>
      </div>

      <div className="card">
        <div className="between">
          <strong>KYC</strong>
          {kyc ? (
            <StatusBadge status={kyc.status} />
          ) : (
            <span className="badge badge-warn">not submitted</span>
          )}
        </div>
        <p className="muted">
          Required before payouts.{' '}
          <Link href="/tutor/verification">Manage verification &amp; KYC</Link>
        </p>
      </div>

      <div className="card">
        <div className="between">
          <strong>Online now</strong>
          <button
            type="button"
            className={`chip ${online ? 'chip-active' : ''}`}
            disabled={toggling}
            onClick={() => void toggleOnline()}
          >
            {online ? 'Online' : 'Offline'}
          </button>
        </div>
        <p className="muted">Learners can start a lesson with you while you're online.</p>
      </div>

      {summary && (
        <div className="card">
          <div className="between">
            <strong>Earnings</strong>
            <Link href="/tutor/earnings">View all</Link>
          </div>
          <div className="stat-grid" style={{ marginTop: 8 }}>
            <div className="stat">
              <div className="stat-label">Accrued (unpaid)</div>
              <div className="stat-value num">
                {formatMoney(summary.accruedNetMinor, summary.currency)}
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Paid out</div>
              <div className="stat-value num">
                {formatMoney(summary.paidNetMinor, summary.currency)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
