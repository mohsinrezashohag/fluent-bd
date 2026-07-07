'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { isLearner } from '@/lib/rbac';

export default function LoginPage() {
  const router = useRouter();
  const { status, login } = useAuth();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'authenticated') router.replace('/practice');
  }, [status, router]);

  async function requestOtp(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const { error: reqError } = await apiClient().POST('/auth/otp/request', { body: { phone } });
    setBusy(false);
    if (reqError) {
      setError('Could not send a code. Check the phone number and try again.');
      return;
    }
    setStep('code');
  }

  async function verifyOtp(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const { data, error: verifyError } = await apiClient().POST('/auth/otp/verify', {
      body: { phone, code },
    });
    if (verifyError || !data) {
      setBusy(false);
      setError('Invalid or expired code.');
      return;
    }
    const session = data.data;
    if (!isLearner(session.user.roles)) {
      setBusy(false);
      setError('This account cannot use the learner app.');
      return;
    }
    await login(session);
    router.replace('/practice');
  }

  return (
    <div className="center">
      <form className="card auth-card" onSubmit={step === 'phone' ? requestOtp : verifyOtp}>
        <h1 style={{ marginTop: 0, fontSize: 22 }}>FluentBD</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Sign in to practice English with a tutor.
        </p>

        {step === 'phone' ? (
          <>
            <label className="field-label" htmlFor="phone">
              Phone
            </label>
            <input
              id="phone"
              className="field"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+8801XXXXXXXXX"
              autoFocus
              required
            />
          </>
        ) : (
          <>
            <label className="field-label" htmlFor="code">
              One-time code sent to {phone}
            </label>
            <input
              id="code"
              className="field"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
              autoFocus
              required
            />
          </>
        )}

        {error && <p className="error">{error}</p>}

        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Please wait…' : step === 'phone' ? 'Send code' : 'Verify'}
        </button>

        {step === 'code' && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%', marginTop: 8 }}
            onClick={() => {
              setStep('phone');
              setCode('');
              setError(null);
            }}
          >
            Use a different number
          </button>
        )}
      </form>
    </div>
  );
}
