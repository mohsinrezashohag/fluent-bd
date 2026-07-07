/** Render an ISO timestamp in the viewer's locale; fall back to the raw string if unparseable. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * Format integer minor units (CLAUDE.md §6.3) for display. Pilot assumption: 2-decimal minor units
 * (correct for BDT and most launch currencies). With a currency code, uses the locale currency style;
 * without one falls back to a plain 2-dp number.
 */
export function formatMoney(amountMinor: number, currency?: string | null): string {
  const major = amountMinor / 100;
  if (!currency) {
    return major.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(major);
  } catch {
    return `${major.toFixed(2)} ${currency}`;
  }
}

/** Format a whole number of seconds as mm:ss (used by the lesson timer). */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60)
    .toString()
    .padStart(2, '0');
  const ss = (s % 60).toString().padStart(2, '0');
  return `${mm}:${ss}`;
}
