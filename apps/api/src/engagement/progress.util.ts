/** Progress streak helpers. Dates are handled as `YYYY-MM-DD` strings (matching the `date` column). */

/** The UTC calendar date (`YYYY-MM-DD`) of a timestamp — the lesson's day for streak math. */
export function utcDateStr(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** A stored `date` value (string or Date, depending on driver) normalised to `YYYY-MM-DD`, or null. */
export function toDateStr(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string' && value.length >= 10) return value.slice(0, 10);
  return null;
}

/** Shift a `YYYY-MM-DD` date by `n` days (UTC), returning `YYYY-MM-DD`. */
export function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface StreakResult {
  streak: number;
  lastActive: string;
}

/**
 * Consecutive-day streak. `activity` is the lesson day; `prev` the stored last-active day.
 * - first ever (prev null) → 1.
 * - same day or an older (out-of-order) event → unchanged (the streak/last-active don't move).
 * - the next calendar day → +1; any larger gap → reset to 1.
 */
export function nextStreak(
  prev: string | null,
  activity: string,
  currentStreak: number,
): StreakResult {
  if (prev === null) return { streak: 1, lastActive: activity };
  if (activity <= prev) return { streak: currentStreak, lastActive: prev };
  return { streak: activity === addDays(prev, 1) ? currentStreak + 1 : 1, lastActive: activity };
}

/** True if a stored last-active day keeps a streak "live" relative to `today` (today or yesterday). */
export function isStreakLive(lastActive: string | null, today: string): boolean {
  return lastActive !== null && (lastActive === today || lastActive === addDays(today, -1));
}
