'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { isTutor } from '@/lib/rbac';

/** Tutor landing: route to the dashboard if already a tutor, else to the application flow. */
export default function TutorIndex() {
  const { status, user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === 'authenticated') {
      router.replace(isTutor(user?.roles) ? '/tutor/dashboard' : '/tutor/apply');
    }
  }, [status, user, router]);
  return (
    <div className="center">
      <p className="muted">Loading…</p>
    </div>
  );
}
