'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { Modal } from '@/components/Modal';
import { apiClient } from '@/lib/api';
import { formatDuration } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/motion';
import type { EndResult, JoinTokenView, SessionView } from '@/lib/web-views';

/** Simulated live lesson (mock media — real LiveKit deferred). On end, the real charge flow runs. */
export default function LessonPage() {
  const sessionId = useParams<{ id: string }>().id;
  const router = useRouter();
  const [session, setSession] = useState<SessionView | null>(null);
  const [join, setJoin] = useState<JoinTokenView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [seconds, setSeconds] = useState(0);
  const [ending, setEnding] = useState(false);
  const [result, setResult] = useState<EndResult | null>(null);
  const startedRef = useRef(Date.now());
  const roomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void (async () => {
      const s = await apiClient().GET('/sessions/{id}', { params: { path: { id: sessionId } } });
      if (s.error || !s.data) {
        setLoadError(true);
        return;
      }
      setSession(s.data.data);
      setMode(s.data.data.mode === 'audio' ? 'audio' : 'video');
      const j = await apiClient().POST('/sessions/{id}/join', {
        params: { path: { id: sessionId } },
      });
      if (j.data) setJoin(j.data.data);
    })();
  }, [sessionId]);

  useEffect(() => {
    if (result) return;
    const t = setInterval(
      () => setSeconds(Math.floor((Date.now() - startedRef.current) / 1000)),
      1000,
    );
    return () => clearInterval(t);
  }, [result]);

  async function end() {
    if (ending) return;
    setEnding(true);
    const r = await apiClient().POST('/sessions/{id}/end', {
      params: { path: { id: sessionId } },
      body: { outcome: 'completed' },
    });
    setEnding(false);
    if (r.data) setResult(r.data.data);
  }

  // Lesson-join transition: the room rises into view once the session is ready.
  useGSAP(
    () => {
      if (!session || prefersReducedMotion()) return;
      gsap.from('.lesson-stage', {
        opacity: 0,
        y: 16,
        scale: 0.985,
        duration: 0.45,
        ease: 'power2.out',
      });
    },
    { scope: roomRef, dependencies: [session] },
  );

  if (loadError) return <p className="error">Could not load this lesson.</p>;
  if (!session) return <p className="muted">Connecting…</p>;

  return (
    <div ref={roomRef}>
      <h1 className="page-title">Live lesson</h1>
      <div className="lesson-stage">
        <div>
          <div className="lesson-timer">{formatDuration(seconds)}</div>
          <p className="muted">
            {mode === 'video' ? '📹 Video' : '🎤 Audio'} room — mock media (LiveKit deferred)
          </p>
          {join && (
            <p className="mono" style={{ wordBreak: 'break-all' }}>
              room {join.roomId}
            </p>
          )}
        </div>
      </div>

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

      <button type="button" className="btn btn-danger" disabled={ending} onClick={end}>
        {ending ? 'Ending…' : 'End lesson'}
      </button>

      {result && (
        <Modal title="Lesson ended" onClose={() => router.push('/practice')}>
          {result.charge ? (
            <p>
              {result.charge.fundedByEntitlement
                ? 'This lesson was covered by your pack/pass.'
                : 'Charged to your wallet balance.'}
            </p>
          ) : (
            <p>No charge for this lesson.</p>
          )}
          <button type="button" className="btn" onClick={() => router.push('/practice')}>
            Back to practice
          </button>
        </Modal>
      )}
    </div>
  );
}
