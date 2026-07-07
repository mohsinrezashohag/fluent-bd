/** Render an ISO timestamp in the viewer's locale; fall back to the raw string if unparseable. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * Format integer minor units (CLAUDE.md §6.3) for display. Pilot assumption: 2-decimal minor units
 * (correct for BDT and most launch currencies). With a currency code, uses the locale currency style;
 * without one (e.g. an account that has no entries yet) falls back to a plain 2-dp number.
 */
export function formatMoney(amountMinor: number, currency?: string | null): string {
  const major = amountMinor / 100;
  if (!currency) {
    return major.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(major);
  } catch {
    // Unknown ISO code — degrade gracefully rather than throw in the UI.
    return `${major.toFixed(2)} ${currency}`;
  }
}

/** Format a 0..1 ratio as a percentage (e.g. 0.4231 → "42.3%"). */
export function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}
