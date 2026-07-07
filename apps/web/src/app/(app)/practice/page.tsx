'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DataState } from '@/components/DataState';
import { TutorCard } from '@/components/TutorCard';
import { apiClient } from '@/lib/api';
import { toCursorPage } from '@/lib/cursor';
import { EMPTY_FILTERS, buildTutorsQuery, type DiscoveryFilters } from '@/lib/discovery';
import { useListEntrance } from '@/lib/motion';
import { useCursorList } from '@/lib/use-cursor-list';
import type { Accent, Track, TutorCardView } from '@/lib/web-views';

/** Discovery / "practice now" — filter tutors, favourite them, open a profile to start a lesson. */
export default function PracticePage() {
  const [tab, setTab] = useState<'all' | 'favourites'>('all');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [accents, setAccents] = useState<Accent[]>([]);
  const [draft, setDraft] = useState<DiscoveryFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<DiscoveryFilters>(EMPTY_FILTERS);

  const [favIds, setFavIds] = useState<Set<string>>(new Set());
  const [favTutors, setFavTutors] = useState<TutorCardView[]>([]);
  const [favLoading, setFavLoading] = useState(true);
  const [favError, setFavError] = useState(false);

  const accentLabels = useMemo(() => new Map(accents.map((a) => [a.id, a.label])), [accents]);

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
  }, []);

  const loadFavourites = useCallback(async () => {
    setFavLoading(true);
    setFavError(false);
    const r = await apiClient().GET('/favourites');
    setFavLoading(false);
    if (r.error || !r.data) {
      setFavError(true);
      return;
    }
    setFavTutors(r.data.data);
    setFavIds(new Set(r.data.data.map((t) => t.userId)));
  }, []);
  useEffect(() => {
    void loadFavourites();
  }, [loadFavourites]);

  const fetcher = useCallback(
    (cursor: string | null) =>
      apiClient()
        .GET('/tutors', { params: { query: buildTutorsQuery(filters, cursor) } })
        .then((r) => toCursorPage<TutorCardView>(r)),
    [filters],
  );
  const { items, loading, error, hasMore, loadMore } = useCursorList(fetcher, [filters]);

  // Purposeful entrance: stagger the discovery cards in once, the first time results land.
  const listScope = useRef<HTMLDivElement>(null);
  useListEntrance(listScope, !loading && items.length > 0);

  async function toggleFavourite(tutor: TutorCardView) {
    const id = tutor.userId;
    if (favIds.has(id)) {
      setFavIds((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      setFavTutors((l) => l.filter((t) => t.userId !== id));
      await apiClient().DELETE('/favourites/{tutorId}', { params: { path: { tutorId: id } } });
    } else {
      setFavIds((s) => new Set(s).add(id));
      setFavTutors((l) => (l.some((t) => t.userId === id) ? l : [...l, tutor]));
      await apiClient().POST('/favourites', { body: { tutorId: id } });
    }
  }

  const accentLabel = (t: TutorCardView) => (t.accentId ? accentLabels.get(t.accentId) : undefined);

  return (
    <div ref={listScope}>
      <h1 className="page-title">Practice now</h1>
      <div className="toolbar">
        <button
          type="button"
          className={`chip ${tab === 'all' ? 'chip-active' : ''}`}
          onClick={() => setTab('all')}
        >
          All tutors
        </button>
        <button
          type="button"
          className={`chip ${tab === 'favourites' ? 'chip-active' : ''}`}
          onClick={() => setTab('favourites')}
        >
          Favourites
        </button>
      </div>

      {tab === 'all' ? (
        <>
          <form
            className="card"
            style={{ marginBottom: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              setFilters(draft);
            }}
          >
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <select
                className="field"
                style={{ margin: 0, width: 'auto' }}
                value={draft.trackId}
                onChange={(e) => setDraft((d) => ({ ...d, trackId: e.target.value }))}
              >
                <option value="">Any track</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select
                className="field"
                style={{ margin: 0, width: 'auto' }}
                value={draft.accentId}
                onChange={(e) => setDraft((d) => ({ ...d, accentId: e.target.value }))}
              >
                <option value="">Any accent</option>
                {accents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
              <select
                className="field"
                style={{ margin: 0, width: 'auto' }}
                value={draft.minRating}
                onChange={(e) => setDraft((d) => ({ ...d, minRating: e.target.value }))}
              >
                <option value="">Any rating</option>
                <option value="4">4+ ★</option>
                <option value="4.5">4.5+ ★</option>
              </select>
              <label className="chip">
                <input
                  type="checkbox"
                  checked={draft.online}
                  onChange={(e) => setDraft((d) => ({ ...d, online: e.target.checked }))}
                />
                Online now
              </label>
              <button type="submit" className="btn btn-sm">
                Apply
              </button>
            </div>
          </form>

          <DataState
            loading={loading}
            error={error}
            empty={items.length === 0}
            emptyLabel="No tutors match your filters."
          >
            <div className="list">
              {items.map((t) => (
                <TutorCard
                  key={t.userId}
                  tutor={t}
                  accentLabel={accentLabel(t)}
                  isFavourite={favIds.has(t.userId)}
                  onToggleFavourite={() => void toggleFavourite(t)}
                />
              ))}
            </div>
            {hasMore && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ marginTop: 12 }}
                disabled={loading}
                onClick={loadMore}
              >
                {loading ? 'Loading…' : 'Load more'}
              </button>
            )}
          </DataState>
        </>
      ) : (
        <DataState
          loading={favLoading}
          error={favError}
          empty={favTutors.length === 0}
          emptyLabel="No favourites yet — tap ♡ on a tutor."
        >
          <div className="list">
            {favTutors.map((t) => (
              <TutorCard
                key={t.userId}
                tutor={t}
                accentLabel={accentLabel(t)}
                isFavourite={favIds.has(t.userId)}
                onToggleFavourite={() => void toggleFavourite(t)}
              />
            ))}
          </div>
        </DataState>
      )}
    </div>
  );
}
