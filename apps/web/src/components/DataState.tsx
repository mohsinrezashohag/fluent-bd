import { type ReactNode } from 'react';

/**
 * Standard list states. Shows a neutral loader on the first load, an error line on failure, and an
 * empty message when there is no data; otherwise renders `children`. "Loading more" (append) is left
 * to the caller so the existing items stay visible.
 */
export function DataState({
  loading,
  error,
  empty,
  emptyLabel = 'Nothing to show.',
  children,
}: {
  loading: boolean;
  error: boolean;
  empty: boolean;
  emptyLabel?: string;
  children: ReactNode;
}) {
  if (error) {
    return <p className="error">Something went wrong loading this view. Please try again.</p>;
  }
  if (loading && empty) {
    return <p className="muted">Loading…</p>;
  }
  if (empty) {
    return <p className="muted">{emptyLabel}</p>;
  }
  return <>{children}</>;
}
