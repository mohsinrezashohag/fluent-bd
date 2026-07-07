import type { components } from '@fluentbd/shared/client';

/**
 * View-model aliases derived from the generated OpenAPI client (CLAUDE.md §9 — the admin app does NOT
 * hand-roll API types). Each is the response payload schema the API documents via `@ApiEnvelope(Dto)`.
 */
export type AdminUserView = components['schemas']['AdminUserViewDto'];
export type VerificationView = components['schemas']['VerificationViewDto'];
export type ReportView = components['schemas']['ReportViewDto'];
export type AuditLogView = components['schemas']['AuditLogViewDto'];
export type DecideVerificationBody = components['schemas']['DecideVerificationDto'];

// Finance console (Stage 12).
export type ReconciliationView = components['schemas']['ReconciliationDto'];
export type LedgerAccountsView = components['schemas']['LedgerAccountsDto'];
export type MetricsView = components['schemas']['MetricsDto'];
export type PayoutRunView = components['schemas']['PayoutRunDto'];
export type PayoutView = components['schemas']['PayoutDto'];
export type PayoutRunSummaryView = components['schemas']['PayoutRunSummaryDto'];
export type CreatePayoutRunBody = components['schemas']['CreatePayoutRunDto'];
