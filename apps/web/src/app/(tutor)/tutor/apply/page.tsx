'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { isTutor } from '@/lib/rbac';
import { uploadForm } from '@/lib/upload';
import type { Accent, TutorProfile } from '@/lib/web-views';

/** Tutor onboarding — submit an application (multipart: profile + optional intro video). On success the
 *  `tutor` role is granted, so we refresh the token before entering the tutor app. */
export default function TutorApplyPage() {
  const router = useRouter();
  const { user, reloadUser } = useAuth();
  const [accents, setAccents] = useState<Accent[]>([]);
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [accentId, setAccentId] = useState('');
  const [video, setVideo] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isTutor(user?.roles)) router.replace('/tutor/dashboard');
  }, [user, router]);

  useEffect(() => {
    void apiClient()
      .GET('/accents')
      .then((r) => {
        if (r.data) setAccents(r.data.data);
      });
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    if (headline.trim()) fd.append('headline', headline.trim());
    if (bio.trim()) fd.append('bio', bio.trim());
    if (accentId) fd.append('accentId', accentId);
    if (video) fd.append('introVideo', video);

    const res = await uploadForm<TutorProfile>('/tutor/applications', fd);
    if (!res.data) {
      setBusy(false);
      setError('Could not submit your application. Please try again.');
      return;
    }
    // The new `tutor` role isn't in the current JWT — rotate the token, then enter the tutor app.
    await reloadUser();
    router.replace('/tutor/dashboard');
  }

  return (
    <div>
      <h1 className="page-title">Become a tutor</h1>
      <p className="muted">
        Tell learners about yourself. Staff review every application before you go live.
      </p>
      <form className="card" onSubmit={submit}>
        <label className="field-label" htmlFor="headline">
          Headline
        </label>
        <input
          id="headline"
          className="field"
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          placeholder="IELTS 7.5 speaking coach"
          maxLength={120}
        />
        <label className="field-label" htmlFor="bio">
          About you
        </label>
        <textarea
          id="bio"
          className="field"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={2000}
        />
        <label className="field-label" htmlFor="accent">
          Accent
        </label>
        <select
          id="accent"
          className="field"
          value={accentId}
          onChange={(e) => setAccentId(e.target.value)}
        >
          <option value="">Prefer not to say</option>
          {accents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <label className="field-label" htmlFor="video">
          Intro video (optional)
        </label>
        <input
          id="video"
          className="field"
          type="file"
          accept="video/*"
          onChange={(e) => setVideo(e.target.files?.[0] ?? null)}
        />
        {error && <p className="error">{error}</p>}
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Submitting…' : 'Submit application'}
        </button>
      </form>
    </div>
  );
}
