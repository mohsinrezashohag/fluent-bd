'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';

const NAV_SECTIONS = [
  {
    section: null,
    items: [
      { href: '/dashboard', label: 'Dashboard' },
      { href: '/tutor-vetting', label: 'Tutor vetting' },
      { href: '/users', label: 'Users' },
      { href: '/moderation', label: 'Moderation' },
      { href: '/audit', label: 'Audit log' },
    ],
  },
  {
    section: 'Finance',
    items: [
      { href: '/finance/reconciliation', label: 'Reconciliation' },
      { href: '/finance/ledger-accounts', label: 'Ledger accounts' },
      { href: '/finance/payouts', label: 'Payout runs' },
      { href: '/finance/metrics', label: 'Metrics' },
    ],
  },
] as const;

/** The authenticated back-office chrome: sidebar + topbar with the staff user and a logout action. */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  return (
    <div className="shell">
      <aside className="sidebar">
        <strong className="sidebar-brand">FluentBD Admin</strong>
        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((group) => (
            <div key={group.section ?? 'root'} className="nav-group">
              {group.section && <div className="nav-section">{group.section}</div>}
              {group.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`nav-link ${active ? 'nav-link-active' : ''}`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>
      <main>
        <header className="topbar">
          <span className="muted">{user?.displayName ?? user?.phone}</span>
          <button className="btn btn-ghost" type="button" onClick={() => void logout()}>
            Log out
          </button>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}
