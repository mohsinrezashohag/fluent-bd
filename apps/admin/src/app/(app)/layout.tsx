'use client';

import { type ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { RequireStaff } from '@/components/RequireStaff';

/** Everything in the (app) route group is behind the fail-closed staff gate + the admin shell. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <RequireStaff>
      <AppShell>{children}</AppShell>
    </RequireStaff>
  );
}
