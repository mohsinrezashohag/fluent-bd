export interface DiscoveryFilters {
  trackId: string;
  accentId: string;
  minRating: string;
  online: boolean;
}

/** openapi-fetch deep-object-serializes the `filter` object → `?filter[track]=…` (the API's convention). */
export interface TutorsQuery {
  cursor?: string;
  online?: string;
  filter?: Record<string, string>;
}

export const EMPTY_FILTERS: DiscoveryFilters = {
  trackId: '',
  accentId: '',
  minRating: '',
  online: false,
};

/** Build the `/tutors` query from the UI filters + cursor (omitting empty values). Pure — unit-tested. */
export function buildTutorsQuery(filters: DiscoveryFilters, cursor: string | null): TutorsQuery {
  const filter: Record<string, string> = {};
  if (filters.trackId) filter.track = filters.trackId;
  if (filters.accentId) filter.accent = filters.accentId;
  if (filters.minRating) filter.rating = filters.minRating;

  const query: TutorsQuery = {};
  if (cursor) query.cursor = cursor;
  if (filters.online) query.online = 'true';
  if (Object.keys(filter).length > 0) query.filter = filter;
  return query;
}
