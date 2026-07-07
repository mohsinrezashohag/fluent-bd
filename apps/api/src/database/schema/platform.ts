// Platform context — moderation reports, RBAC (roles/permissions), audit log, the event outbox, and
// feature flags (CLAUDE.md §4/§7; TD §2.6/§2.10). reports + audit_logs use polymorphic
// (target_type, target_id) references so any object is flaggable/auditable without a new table
// (TD §0.5). reporter/handler/actor user ids and outbox aggregate ids are plain UUIDs to other
// contexts (no database FK; §7). role_permissions FKs stay within this context.
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const reportStatusEnum = pgEnum('report_status', ['open', 'actioned', 'dismissed']);

export const reports = pgTable(
  'reports',
  {
    ...auditColumns,
    reporterUserId: uuid('reporter_user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    targetType: text('target_type').notNull(), // polymorphic ref_type: session|user|review|… (TD §0.5)
    targetId: uuid('target_id').notNull(), // polymorphic ref_id — points at any context (no DB FK)
    reason: text('reason').notNull(),
    status: reportStatusEnum('status').notNull().default('open'),
    handledBy: uuid('handled_by'), // cross-context → identity.users.id
    handledAt: timestamp('handled_at', { withTimezone: true }),
  },
  (t) => [
    index('reports_status_idx').on(t.status),
    index('reports_target_idx').on(t.targetType, t.targetId),
  ],
);

// RBAC for staff — data-driven roles and permissions joined by role_permissions (all within platform).
export const roles = pgTable(
  'roles',
  {
    ...auditColumns,
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
  },
  (t) => [uniqueIndex('roles_code_uq').on(t.code)],
);

export const permissions = pgTable(
  'permissions',
  {
    ...auditColumns,
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
  },
  (t) => [uniqueIndex('permissions_code_uq').on(t.code)],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    ...auditColumns,
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id), // within platform
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id), // within platform
  },
  (t) => [uniqueIndex('role_permissions_role_permission_uq').on(t.roleId, t.permissionId)],
);

// Append-only audit trail of privileged actions (CLAUDE.md §10). Polymorphic target; actor is a
// plain UUID to identity.users (no DB FK; §7).
export const auditLogs = pgTable(
  'audit_logs',
  {
    ...auditColumns,
    actorUserId: uuid('actor_user_id'), // cross-context → identity.users.id (no DB FK; §7)
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    before: jsonb('before')
      .notNull()
      .default(sql`'{}'::jsonb`),
    after: jsonb('after')
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: text('ip'),
  },
  (t) => [
    index('audit_logs_actor_idx').on(t.actorUserId),
    index('audit_logs_target_idx').on(t.targetType, t.targetId),
  ],
);

// The decoupling seam (TD §0.8): state changes emit an event here; an async worker publishes it.
export const outboxEvents = pgTable(
  'outbox_events',
  {
    ...auditColumns,
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (t) => [
    // Partial index over the poller's hot path: unpublished events, oldest first.
    index('outbox_events_unpublished_idx')
      .on(t.createdAt)
      .where(sql`${t.publishedAt} is null`),
    index('outbox_events_aggregate_idx').on(t.aggregateType, t.aggregateId),
  ],
);

export const featureFlags = pgTable(
  'feature_flags',
  {
    ...auditColumns,
    key: text('key').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    rules: jsonb('rules')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [uniqueIndex('feature_flags_key_uq').on(t.key)],
);
