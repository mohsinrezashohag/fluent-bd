'use client';

import { useAuth } from '@/lib/auth-context';

export default function DashboardPage() {
  const { user } = useAuth();
  return (
    <div className="card" style={{ maxWidth: 'none' }}>
      <h1 style={{ marginTop: 0 }}>Dashboard</h1>
      <p className="muted">
        Welcome, {user?.displayName ?? user?.phone}. This is a placeholder — tutor vetting, finance,
        and moderation screens land here next.
      </p>
    </div>
  );
}
