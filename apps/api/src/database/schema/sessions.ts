// Sessions context — sessions plus participants, feedback, exercises, reviews (CLAUDE.md §2/§4;
// TD §2.5). The `ai` session type and `predicted_band` are Stage-2 slots only — no AI behaviour in
// the pilot. Child tables FK to sessions.id (same context, real FK); user/track/language ids are
// plain UUIDs to other contexts (no DB FK; §7).
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns } from './_shared/columns';

export const sessionTypeEnum = pgEnum('session_type', ['human_1on1', 'group', 'ai']); // 'ai' = Stage-2 slot
export const sessionModeEnum = pgEnum('session_mode', ['video', 'audio']);
export const sessionStatusEnum = pgEnum('session_status', [
  'active',
  'completed',
  'failed',
  'cancelled',
]);
export const sessionParticipantRoleEnum = pgEnum('session_participant_role', [
  'learner',
  'tutor',
  'host',
]);
export const exerciseStatusEnum = pgEnum('exercise_status', ['assigned', 'done', 'skipped']);

export const sessions = pgTable(
  'sessions',
  {
    ...auditColumns,
    type: sessionTypeEnum('type').notNull(),
    trackId: uuid('track_id'), // cross-context → catalogue.tracks.id (no DB FK; §7)
    learnerUserId: uuid('learner_user_id'), // cross-context → identity.users.id
    tutorUserId: uuid('tutor_user_id'), // cross-context → identity.users.id (null for AI sessions)
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    durationSec: integer('duration_sec').notNull().default(0),
    mode: sessionModeEnum('mode').notNull(),
    recordingUrl: text('recording_url'),
    status: sessionStatusEnum('status').notNull().default('active'),
  },
  (t) => [
    index('sessions_learner_started_idx').on(t.learnerUserId, t.startedAt),
    index('sessions_tutor_idx').on(t.tutorUserId),
  ],
);

export const sessionParticipants = pgTable(
  'session_participants',
  {
    ...auditColumns,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id), // within sessions context
    userId: uuid('user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    role: sessionParticipantRoleEnum('role').notNull(),
  },
  (t) => [
    uniqueIndex('session_participants_session_user_uq').on(t.sessionId, t.userId),
    index('session_participants_user_idx').on(t.userId),
  ],
);

export const sessionFeedback = pgTable(
  'session_feedback',
  {
    ...auditColumns,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    predictedBand: numeric('predicted_band', { precision: 2, scale: 1 }), // score; Stage-2 slot, null in pilot
    criteria: jsonb('criteria')
      .notNull()
      .default(sql`'{}'::jsonb`),
    summary: text('summary'),
    languageId: uuid('language_id'), // cross-context → catalogue.languages.id
  },
  (t) => [index('session_feedback_session_idx').on(t.sessionId)],
);

export const sessionExercises = pgTable(
  'session_exercises',
  {
    ...auditColumns,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    learnerUserId: uuid('learner_user_id').notNull(), // cross-context → identity.users.id
    kind: text('kind').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: exerciseStatusEnum('status').notNull().default('assigned'),
  },
  (t) => [index('session_exercises_learner_status_idx').on(t.learnerUserId, t.status)],
);

export const reviews = pgTable(
  'reviews',
  {
    ...auditColumns,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    raterUserId: uuid('rater_user_id').notNull(), // cross-context → identity.users.id
    rateeUserId: uuid('ratee_user_id').notNull(), // cross-context → identity.users.id
    score: integer('score').notNull(),
    text: text('text'),
  },
  (t) => [
    index('reviews_session_idx').on(t.sessionId),
    index('reviews_ratee_idx').on(t.rateeUserId),
    // One review per rater per session (two-way: learner→tutor and tutor→learner are distinct raters).
    uniqueIndex('reviews_session_rater_uq').on(t.sessionId, t.raterUserId),
    check('reviews_score_range', sql`${t.score} between 1 and 5`),
  ],
);
