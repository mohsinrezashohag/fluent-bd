'use client';

import { type ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { RequireLearner } from '@/components/RequireLearner';

/** Everything in the (app) route group is behind the fail-closed learner gate + the mobile shell. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <RequireLearner>
      <AppShell>{children}</AppShell>
    </RequireLearner>
  );
}
