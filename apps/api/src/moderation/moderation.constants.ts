/**
 * Moderation reports (TD §2.6). The report target is polymorphic `(target_type, target_id)` so any
 * object is flaggable without a new table (TD §0.5). We validate the target STRUCTURALLY — the type
 * must be a known flaggable kind and the id a UUID — but we do NOT verify the target exists in its
 * owning context: that would mean querying another context's tables, which §7 forbids (and the
 * polymorphic ref is intentionally decoupled). Staff close out a report by acting or dismissing it.
 */
export const REPORT_TARGET_TYPE = {
  SESSION: 'session',
  USER: 'user',
  REVIEW: 'review',
} as const;

export type ReportTargetType = (typeof REPORT_TARGET_TYPE)[keyof typeof REPORT_TARGET_TYPE];

/** The flaggable target kinds a `POST /reports` may reference (extensible — add a value, no migration). */
export const REPORT_TARGET_TYPES: readonly string[] = Object.values(REPORT_TARGET_TYPE);

/** reports.status lifecycle — mirrors the `report_status` enum (open → actioned|dismissed). */
export const REPORT_STATUS = {
  OPEN: 'open',
  ACTIONED: 'actioned',
  DISMISSED: 'dismissed',
} as const;

export type ReportStatus = (typeof REPORT_STATUS)[keyof typeof REPORT_STATUS];

/** The two terminal resolutions a staff member may apply to an open report. */
export const REPORT_RESOLUTION = [REPORT_STATUS.ACTIONED, REPORT_STATUS.DISMISSED] as const;

/** The audit_log action recorded when staff resolve a report (CLAUDE.md §10). */
export const AUDIT_ACTION_REPORT_RESOLVED = 'report_resolved';
