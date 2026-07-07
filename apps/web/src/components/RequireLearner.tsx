'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { isLearner } from '@/lib/rbac';

/**
 * Fail-closed auth gate (CLAUDE.md §10). Renders children ONLY when the session is a confirmed learner;
 * otherwise it shows a neutral loader and (once the session is known) redirects to /login. App content
 * is never rendered for a missing/expired/non-learner session — no flash.
 */
export function RequireLearner({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const router = useRouter();
  const allowed = status === 'authenticated' && isLearner(user?.roles);

  useEffect(() => {
    if (status === 'unauthenticated' || (status === 'authenticated' && !isLearner(user?.roles))) {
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
