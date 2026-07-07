'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';
import { isTutor } from '@/lib/rbac';

const TABS = [
  { href: '/tutor/dashboard', label: 'Home', icon: '🏠' },
  { href: '/tutor/sessions', label: 'Sessions', icon: '🎓' },
  { href: '/tutor/earnings', label: 'Earnings', icon: '💰' },
  { href: '/tutor/profile', label: 'Profile', icon: '👤' },
] as const;

/** Tutor (supply-side) chrome: top bar + a bottom tab bar shown once the user is a tutor; the apply
 *  screen renders with just the top bar. Includes a "Learn" link back to the learner app. */
export function TutorShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const tutor = isTutor(user?.roles);
  return (
    <div className="app">
      <header className="appbar">
        <Link href={tutor ? '/tutor/dashboard' : '/tutor'} className="brand">
          FluentBD · Teach
        </Link>
        {tutor && (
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
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Link href="/practice" className="btn btn-ghost btn-sm">
            Learn
          </Link>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => void logout()}>
            Log out
          </button>
        </div>
      </header>

      <main className="app-content">{children}</main>

      {tutor && (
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
      )}
    </div>
  );
}
