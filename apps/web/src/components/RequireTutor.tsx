'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { isTutor } from '@/lib/rbac';

/**
 * Fail-closed tutor gate (CLAUDE.md §10). Renders children only for a confirmed `tutor` session;
 * an authenticated non-tutor is sent to the application flow (`/tutor/apply`), an unauthenticated user
 * to `/login`. Tutor content never flashes for a non-tutor/expired token.
 */
export function RequireTutor({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const router = useRouter();
  const allowed = status === 'authenticated' && isTutor(user?.roles);

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
    else if (status === 'authenticated' && !isTutor(user?.roles)) router.replace('/tutor/apply');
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
