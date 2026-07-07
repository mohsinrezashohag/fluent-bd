'use client';

import Link from 'next/link';
import type { TutorCardView } from '@/lib/web-views';

/** A discovery card: tutor headline, accent, band, rating, online status + a favourite toggle. */
export function TutorCard({
  tutor,
  accentLabel,
  isFavourite,
  onToggleFavourite,
}: {
  tutor: TutorCardView;
  accentLabel?: string;
  isFavourite: boolean;
  onToggleFavourite: () => void;
}) {
  return (
    <div className="card">
      <div className="between">
        <Link href={`/tutors/${tutor.userId}`} style={{ fontWeight: 600, fontSize: 16 }}>
          {tutor.headline ?? 'FluentBD tutor'}
        </Link>
        <button
          type="button"
          className="btn-ghost btn-sm"
          aria-label={isFavourite ? 'Remove favourite' : 'Add favourite'}
          onClick={onToggleFavourite}
        >
          {isFavourite ? '♥' : '♡'}
        </button>
      </div>
      <div className="muted" style={{ marginTop: 4 }}>
        {accentLabel ? `${accentLabel} · ` : ''}Band {tutor.verifiedBand ?? '—'} · ★{' '}
        {tutor.ratingAvg} ({tutor.ratingCount})
      </div>
      <div className="between" style={{ marginTop: 12 }}>
        <span className="muted">
          <span className={`dot ${tutor.online ? 'dot-on' : ''}`} />{' '}
          {tutor.online ? 'Online now' : 'Offline'}
        </span>
        <Link href={`/tutors/${tutor.userId}`} className="chip">
          View profile
        </Link>
      </div>
    </div>
  );
}
