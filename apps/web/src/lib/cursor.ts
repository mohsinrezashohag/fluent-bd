export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** The shape of an openapi-fetch result for a cursor-paginated list endpoint. */
export interface ListResult<T> {
  data?: { data?: T[]; meta?: { pagination?: { next_cursor?: string | null } } };
  error?: unknown;
}

/**
 * Narrow an openapi-fetch list result (`{ data: { data, meta }, error }`) into a cursor page, or throw
 * on a failed/empty response so callers handle a single error path. Pure — unit-tested directly.
 */
export function toCursorPage<T>(result: ListResult<T>): CursorPage<T> {
  if (result.error || !result.data) {
    throw new Error('request_failed');
  }
  return {
    items: result.data.data ?? [],
    nextCursor: result.data.meta?.pagination?.next_cursor ?? null,
  };
}
