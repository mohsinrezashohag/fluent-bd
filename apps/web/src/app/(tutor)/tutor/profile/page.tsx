'use client';

import { useEffect, useState } from 'react';
import { RequireTutor } from '@/components/RequireTutor';
import { apiClient } from '@/lib/api';
import type { Accent, Track, TutorProfile } from '@/lib/web-views';

export default function ProfilePage() {
  return (
    <RequireTutor>
      <ProfileEditor />
    </RequireTutor>
  );
}

interface SlotDraft {
  startsAt: string;
  endsAt: string;
}

function ProfileEditor() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [accents, setAccents] = useState<Accent[]>([]);
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [accentId, setAccentId] = useState('');
  const [trackIds, setTrackIds] = useState<string[]>([]);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  const [onlineNow, setOnlineNow] = useState(false);
  const [slots, setSlots] = useState<SlotDraft[]>([]);
  const [availNotice, setAvailNotice] = useState<string | null>(null);
  const [availBusy, setAvailBusy] = useState(false);

  useEffect(() => {
    void apiClient()
      .GET('/tracks')
      .then((r) => {
        if (r.data) setTracks(r.data.data);
      });
    void apiClient()
      .GET('/accents')
      .then((r) => {
        if (r.data) setAccents(r.data.data);
      });
    void apiClient()
      .GET('/tutor/me')
      .then((r) => {
        if (!r.data) return;
        const p: TutorProfile = r.data.data;
        setHeadline(p.headline ?? '');
        setBio(p.bio ?? '');
        setAccentId(p.accentId ?? '');
        setTrackIds(p.trackIds);
      });
    void apiClient()
      .GET('/tutor/me/availability')
      .then((r) => {
        if (!r.data) return;
        setOnlineNow(r.data.data.onlineNow);
        setSlots(r.data.data.slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt })));
      });
  }, []);

  async function saveProfile() {
    if (profileBusy) return;
    setProfileBusy(true);
    setProfileNotice(null);
    const body: { headline: string; bio: string; trackIds: string[]; accentId?: string } = {
      headline,
      bio,
      trackIds,
    };
    if (accentId) body.accentId = accentId;
    const r = await apiClient().PATCH('/tutor/me', { body });
    setProfileBusy(false);
    setProfileNotice(r.data ? 'Profile saved.' : 'Could not save your profile.');
  }

  async function saveAvailability() {
    if (availBusy) return;
    setAvailBusy(true);
    setAvailNotice(null);
    const cleaned = slots
      .filter((s) => s.startsAt && s.endsAt)
      .map((s) => ({
        startsAt: new Date(s.startsAt).toISOString(),
        endsAt: new Date(s.endsAt).toISOString(),
      }));
    const r = await apiClient().PUT('/tutor/me/availability', {
      body: { onlineNow, slots: cleaned },
    });
    setAvailBusy(false);
    if (r.data) {
      setOnlineNow(r.data.data.onlineNow);
      setSlots(r.data.data.slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt })));
      setAvailNotice('Availability saved.');
    } else {
      setAvailNotice('Could not save availability (check that each slot starts before it ends).');
    }
  }

  function toggleTrack(id: string) {
    setTrackIds((ids) => (ids.includes(id) ? ids.filter((t) => t !== id) : [...ids, id]));
  }

  return (
    <div>
      <h1 className="page-title">Profile</h1>

      <div className="card">
        <label className="field-label" htmlFor="headline">
          Headline
        </label>
        <input
          id="headline"
          className="field"
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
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
        <span className="field-label">Tracks you teach</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          {tracks.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`chip ${trackIds.includes(t.id) ? 'chip-active' : ''}`}
              onClick={() => toggleTrack(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
        {profileNotice && <p className="muted">{profileNotice}</p>}
        <button
          type="button"
          className="btn"
          disabled={profileBusy}
          onClick={() => void saveProfile()}
        >
          {profileBusy ? 'Saving…' : 'Save profile'}
        </button>
      </div>

      <h2 className="section-title">Availability</h2>
      <div className="card">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={onlineNow}
            onChange={(e) => setOnlineNow(e.target.checked)}
          />
          Online now (available for instant lessons)
        </label>

        {slots.map((s, i) => (
          <div className="row" key={i} style={{ marginBottom: 8 }}>
            <input
              className="field"
              style={{ margin: 0 }}
              type="datetime-local"
              value={s.startsAt.slice(0, 16)}
              onChange={(e) =>
                setSlots((arr) =>
                  arr.map((x, j) => (j === i ? { ...x, startsAt: e.target.value } : x)),
                )
              }
            />
            <input
              className="field"
              style={{ margin: 0 }}
              type="datetime-local"
              value={s.endsAt.slice(0, 16)}
              onChange={(e) =>
                setSlots((arr) =>
                  arr.map((x, j) => (j === i ? { ...x, endsAt: e.target.value } : x)),
                )
              }
            />
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setSlots((arr) => arr.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ marginBottom: 12 }}
          onClick={() => setSlots((arr) => [...arr, { startsAt: '', endsAt: '' }])}
        >
          + Add slot
        </button>
        {availNotice && <p className="muted">{availNotice}</p>}
        <button
          type="button"
          className="btn"
          disabled={availBusy}
          onClick={() => void saveAvailability()}
        >
          {availBusy ? 'Saving…' : 'Save availability'}
        </button>
      </div>
    </div>
  );
}
