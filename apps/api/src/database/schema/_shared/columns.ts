import { sql } from 'drizzle-orm';
import { jsonb, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The audit/extensibility spine every table must carry (CLAUDE.md §8 / TD §2): UUID primary key,
 * created/updated/deleted timestamps (soft delete via `deletedAt`), and a free-form `metadata`
 * JSONB. Compose into each table:
 *
 *   pgTable('users', { ...auditColumns, phone: text('phone').notNull() })            // synthetic PK
 *   pgTable('tutor_profiles', { userId: uuid('user_id').primaryKey()..., ...timestamps, ...metadataColumn })
 */
export const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
};

export const metadataColumn = {
  metadata: jsonb('metadata')
    .notNull()
    .default(sql`'{}'::jsonb`),
};

/** Full spine for tables keyed by a synthetic UUID (the common case). */
export const auditColumns = {
  id: uuid('id').primaryKey().defaultRandom(),
  ...timestamps,
  ...metadataColumn,
};
