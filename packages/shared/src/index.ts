/**
 * @fluentbd/shared — cross-client shared types + the generated API client.
 *
 * Single source of truth for the API contract (CLAUDE.md §9). The endpoint/entity types are GENERATED
 * from the committed OpenAPI spec (`openapi/openapi.json`) into `./generated/api` and surfaced as
 * `paths`/`components`/`operations`; clients must NOT hand-roll API types. The runtime, typed client
 * factory lives at the `@fluentbd/shared/client` subpath (it pulls in openapi-fetch) so importing this
 * main entry stays runtime-free. The structural helpers below describe the envelope/error/pagination
 * shape and remain generic.
 *
 * Conventions mirror docs/FluentBD_Technical_Design.md §3.1 and CLAUDE.md §9:
 *   - success envelope  { data, meta }
 *   - error envelope    { error: { code, message, details } }
 *   - cursor-based pagination
 */

// Generated OpenAPI types (types only — no runtime). Regenerate with `pnpm openapi`.
export type { paths, components, operations } from './generated/api';

/** Machine-readable error code, e.g. `wallet_insufficient_funds`, `validation_failed`. */
export type ApiErrorCode = string;

/** Standard error body returned by every endpoint on failure. */
export interface ApiError {
  code: ApiErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

/** Top-level error envelope: `{ error: { code, message, details } }`. */
export interface ApiErrorEnvelope {
  error: ApiError;
}

/** Cursor-based pagination metadata. `next_cursor` is `null` on the last page. */
export interface PaginationMeta {
  next_cursor: string | null;
  limit: number;
}

/** Optional response metadata attached alongside `data` (pagination, etc.). */
export interface ResponseMeta {
  pagination?: PaginationMeta;
  [key: string]: unknown;
}

/** Standard success envelope: `{ data, meta? }`. */
export interface ApiResponse<TData> {
  data: TData;
  meta?: ResponseMeta;
}

/** Public-facing user shape returned by the identity endpoints (no PII beyond the user's own). */
export interface AuthUser {
  id: string;
  phone: string;
  displayName: string | null;
  locale: string | null;
  status: 'active' | 'suspended' | 'deleted';
  roles: string[];
}

/** Result of a successful OTP verification: tokens + the authenticated user. */
export interface AuthSession {
  access: string;
  refresh: string;
  user: AuthUser;
}

/** Status of a single dependency probed by the health endpoint. */
export type HealthCheckStatus = 'up' | 'down';

/** Liveness/health payload returned by `GET /health` (outside the `/api/v1` prefix). */
export interface HealthStatus {
  /** `ok` when all dependency checks pass; `degraded` when one or more are down. */
  status: 'ok' | 'degraded';
  /** ISO-8601 timestamp of when the check was served. */
  timestamp: string;
  /** Process uptime in whole seconds. */
  uptimeSeconds: number;
  /** Per-dependency connectivity checks. */
  checks: {
    database: HealthCheckStatus;
  };
}
