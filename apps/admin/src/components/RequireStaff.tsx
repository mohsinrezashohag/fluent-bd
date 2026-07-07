'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { isStaff } from '@/lib/rbac';

/**
 * Fail-closed RBAC gate (CLAUDE.md §10). Renders children ONLY when the session is confirmed staff;
 * otherwise it shows a neutral loader and (once the session is known) redirects to /login. Admin content
 * is never rendered for a missing/expired/non-staff session — no flash.
 */
export function RequireStaff({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const router = useRouter();
  const allowed = status === 'authenticated' && isStaff(user?.roles);

  useEffect(() => {
    if (status === 'unauthenticated' || (status === 'authenticated' && !isStaff(user?.roles))) {
      router.replace('/login');
    }
  }, [status, user, router]);

  if (!allowed) {
    return (
      <div className="center">
        <p className="muted">Checking your session…</p>
      </div>
    );
  }
  return <>{children}</>;
}
