'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { DataState } from '@/components/DataState';
import { Modal } from '@/components/Modal';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { formatDate } from '@/lib/format';
import { useCursorList } from '@/lib/use-cursor-list';
import type { ReviewView, TutorCardView } from '@/lib/web-views';

export default function TutorDetailPage() {
  const tutorId = useParams<{ id: string }>().id;
  const router = useRouter();
  const [tutor, setTutor] = useState<TutorCardView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [isFav, setIsFav] = useState(false);
  const [showStart, setShowStart] = useState(false);
  const [showBook, setShowBook] = useState(false);

  useEffect(() => {
    void apiClient()
      .GET('/tutors/{id}', { params: { path: { id: tutorId } } })
      .then((r) => {
        if (r.error || !r.data) setLoadError(true);
        else setTutor(r.data.data);
      });
    void apiClient()
      .GET('/favourites')
      .then((r) => {
        if (r.data) setIsFav(r.data.data.some((t) => t.userId === tutorId));
      });
  }, [tutorId]);

  const reviewsFetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/tutors/{id}/reviews', {
          params: { path: { id: tutorId }, query: { cursor: cursor || undefined } },
        })
        .then((r) => toCursorPage<ReviewView>(r)),
    [tutorId],
  );
  const reviews = useCursorList(reviewsFetcher, [tutorId]);

  async function toggleFav() {
    if (isFav) {
      setIsFav(false);
      await apiClient().DELETE('/favourites/{tutorId}', { params: { path: { tutorId } } });
    } else {
      setIsFav(true);
      await apiClient().POST('/favourites', { body: { tutorId } });
    }
  }

  if (loadError) return <p className="error">Could not load this tutor.</p>;
  if (!tutor) return <p className="muted">Loading…</p>;

  return (
    <div>
      <div className="card">
        <div className="between">
          <h1 className="page-title" style={{ margin: 0 }}>
            {tutor.headline ?? 'FluentBD tutor'}
          </h1>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void toggleFav()}>
            {isFav ? '♥ Favourited' : '♡ Favourite'}
          </button>
        </div>
        <p className="muted">
          Band {tutor.verifiedBand ?? '—'} · ★ {tutor.ratingAvg} ({tutor.ratingCount}) ·{' '}
          {tutor.online ? 'Online now' : 'Offline'}
        </p>
        {tutor.bio && <p>{tutor.bio}</p>}
        {tutor.introVideoUrl && (
          <p>
            <a href={tutor.introVideoUrl} target="_blank" rel="noreferrer">
              Watch intro video
            </a>
          </p>
        )}
        <div className="toolbar" style={{ marginTop: 8, marginBottom: 0 }}>
          <button type="button" className="btn btn-sm" onClick={() => setShowStart(true)}>
            Start lesson
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowBook(true)}>
            Book later
          </button>
        </div>
      </div>

      <h2 className="section-title">Reviews</h2>
      <DataState
        loading={reviews.loading}
        error={reviews.error}
        empty={reviews.items.length === 0}
        emptyLabel="No reviews yet."
      >
        <div className="list">
          {reviews.items.map((rv) => (
            <div className="card" key={rv.id}>
              <div className="between">
                <strong>★ {rv.score}/5</strong>
                <span className="muted">{formatDate(rv.createdAt)}</span>
              </div>
              {rv.text && <p style={{ marginBottom: 0 }}>{rv.text}</p>}
            </div>
          ))}
        </div>
        {reviews.hasMore && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginTop: 12 }}
            disabled={reviews.loading}
            onClick={reviews.loadMore}
          >
            {reviews.loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </DataState>

      {showStart && (
        <StartModal
          tutorId={tutorId}
          onClose={() => setShowStart(false)}
          onStarted={(sid) => router.push(`/lesson/${sid}`)}
        />
      )}
      {showBook && <BookModal tutorId={tutorId} onClose={() => setShowBook(false)} />}
    </div>
  );
}

function StartModal({
  tutorId,
  onClose,
  onStarted,
}: {
  tutorId: string;
  onClose: () => void;
  onStarted: (sessionId: string) => void;
}) {
  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await apiClient().POST('/sessions', { body: { tutorId, mode } });
    setBusy(false);
    if (r.error || !r.data) {
      setError('Could not start the lesson. Please try again.');
      return;
    }
    onStarted(r.data.data.session.id);
  }

  return (
    <Modal title="Start a lesson" onClose={onClose}>
      <span className="field-label">Mode</span>
      <div className="toolbar">
        <button
          type="button"
          className={`chip ${mode === 'video' ? 'chip-active' : ''}`}
          onClick={() => setMode('video')}
        >
          Video
        </button>
        <button
          type="button"
          className={`chip ${mode === 'audio' ? 'chip-active' : ''}`}
          onClick={() => setMode('audio')}
        >
          Audio
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={start}>
        {busy ? 'Starting…' : 'Start now'}
      </button>
    </Modal>
  );
}

function BookModal({ tutorId, onClose }: { tutorId: string; onClose: () => void }) {
  const [when, setWhen] = useState('');
  const [duration, setDuration] = useState('30');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function book() {
    if (!when) {
      setError('Pick a date and time.');
      return;
    }
    setBusy(true);
    setError(null);
    const r = await apiClient().POST('/bookings', {
      body: {
        tutorId,
        scheduledStart: new Date(when).toISOString(),
        durationMin: Number(duration),
      },
    });
    setBusy(false);
    if (r.error || !r.data) {
      setError('Could not book — please pick a future time.');
      return;
    }
    setDone(true);
  }

  return (
    <Modal title="Book a lesson" onClose={onClose}>
      {done ? (
        <>
          <p>Booked! Your tutor will see it in their schedule.</p>
          <button type="button" className="btn" onClick={onClose}>
            Done
          </button>
        </>
      ) : (
        <>
          <label className="field-label" htmlFor="when">
            When
          </label>
          <input
            id="when"
            className="field"
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
          <label className="field-label" htmlFor="dur">
            Duration (minutes)
          </label>
          <select
            id="dur"
            className="field"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          >
            <option value="15">15</option>
            <option value="30">30</option>
            <option value="45">45</option>
            <option value="60">60</option>
          </select>
          {error && <p className="error">{error}</p>}
          <button type="button" className="btn" disabled={busy} onClick={book}>
            {busy ? 'Booking…' : 'Confirm booking'}
          </button>
        </>
      )}
    </Modal>
  );
}
