// Curriculum context — lessons, certificates (CLAUDE.md §4; TD §2.3). References to Catalogue
// (track/language/level) and Identity (user) are plain UUIDs with NO database FK — cross-context
// links resolve via services, never a schema join, so contexts can split later (CLAUDE.md §7).
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const lessonStatusEnum = pgEnum('lesson_status', ['draft', 'published', 'archived']);

export const lessons = pgTable(
  'lessons',
  {
    ...auditColumns,
    trackId: uuid('track_id').notNull(), // cross-context → catalogue.tracks.id (no DB FK; §7)
    languageId: uuid('language_id').notNull(), // cross-context → catalogue.languages.id (content carries language_id, §8)
    levelId: uuid('level_id'), // cross-context → catalogue.skill_levels.id
    sequence: integer('sequence').notNull(),
    title: text('title').notNull(),
    bodyRef: text('body_ref').notNull(), // CMS / object-store key
    prerequisites: jsonb('prerequisites')
      .notNull()
      .default(sql`'[]'::jsonb`),
    offlinePkgUrl: text('offline_pkg_url'),
    version: integer('version').notNull().default(1),
    status: lessonStatusEnum('status').notNull().default('draft'),
  },
  (t) => [index('lessons_track_lang_seq_idx').on(t.trackId, t.languageId, t.sequence)],
);

export const certificates = pgTable(
  'certificates',
  {
    ...auditColumns,
    userId: uuid('user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    trackId: uuid('track_id').notNull(), // cross-context → catalogue.tracks.id
    levelId: uuid('level_id'), // cross-context → catalogue.skill_levels.id
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    shareToken: text('share_token').notNull(),
  },
  (t) => [
    uniqueIndex('certificates_share_token_uq').on(t.shareToken),
    index('certificates_user_idx').on(t.userId),
  ],
);
