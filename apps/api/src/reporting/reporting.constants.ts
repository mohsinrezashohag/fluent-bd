/**
 * Reporting/BI read-model constants (TD §1.2/§2.12). These endpoints are READ-ONLY aggregations over
 * the transactional tables — no writes, no ledger posting, no new money logic (CLAUDE.md §6).
 */

/** Default `/admin/metrics` window when `from`/`to` are omitted: the trailing 30 days. */
export const DEFAULT_METRICS_WINDOW_DAYS = 30;

/**
 * cost-per-lesson is surfaced as a placeholder until per-session media/AI cost telemetry exists
 * (TD §1.5; AI is Stage 2). Integer minor units — never a float (§6.3).
 */
export const COST_PER_LESSON_PLACEHOLDER_MINOR = 0;
