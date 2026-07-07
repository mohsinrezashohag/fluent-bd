'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { isStaff } from '@/lib/rbac';

export default function LoginPage() {
  const router = useRouter();
  const { status, login } = useAuth();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'authenticated') router.replace('/dashboard');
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
    // Fail closed: a non-staff account never gets a stored session.
    if (!isStaff(session.user.roles)) {
      setBusy(false);
      setError('This account is not authorized for the back-office.');
      return;
    }
    await login(session);
    router.replace('/dashboard');
  }

  return (
    <div className="center">
      <form className="card" onSubmit={step === 'phone' ? requestOtp : verifyOtp}>
        <h1 style={{ marginTop: 0, fontSize: 20 }}>FluentBD Admin</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Staff sign-in
        </p>

        {step === 'phone' ? (
          <>
            <label htmlFor="phone">Phone</label>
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
            <label htmlFor="code">One-time code sent to {phone}</label>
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
