'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';

const TABS = [
  { href: '/practice', label: 'Practice', icon: '🎧' },
  { href: '/wallet', label: 'Wallet', icon: '💳' },
  { href: '/progress', label: 'Progress', icon: '📈' },
  { href: '/notifications', label: 'Alerts', icon: '🔔' },
] as const;

/** Mobile-first learner chrome: a slim top bar + a bottom tab bar (Bangladesh is mobile-web heavy). */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  return (
    <div className="app">
      <header className="appbar">
        <Link href="/practice" className="brand">
          FluentBD
        </Link>
        <nav className="topnav">
          {TABS.map((tab) => {
            const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`topnav-item ${active ? 'topnav-item-active' : ''}`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Link href="/tutor" className="btn btn-ghost btn-sm">
            Teach
          </Link>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => void logout()}>
            {user?.displayName ?? user?.phone ?? 'Log out'}
          </button>
        </div>
      </header>

      <main className="app-content">{children}</main>

      <nav className="tabbar">
        {TABS.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`tab-item ${active ? 'tab-item-active' : ''}`}
            >
              <span aria-hidden>{tab.icon}</span>
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
