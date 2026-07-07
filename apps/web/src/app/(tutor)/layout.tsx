'use client';

import { type ReactNode } from 'react';
import { RequireLearner } from '@/components/RequireLearner';
import { TutorShell } from '@/components/TutorShell';

/** The `(tutor)` group requires authentication (every user is a learner) + the tutor chrome. The apply
 *  screen is reachable by any authenticated user; tutor-only pages add their own `RequireTutor`. */
export default function TutorLayout({ children }: { children: ReactNode }) {
  return (
    <RequireLearner>
      <TutorShell>{children}</TutorShell>
    </RequireLearner>
  );
}
