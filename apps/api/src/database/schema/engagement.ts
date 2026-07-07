// Engagement context — notifications, devices, referrals, learner progress (CLAUDE.md §4; TD §2.10).
// All user/track references are plain UUIDs to identity/catalogue (no database FK; §7). A granted
// referral reward posts a `bonus` ledger entry on the payments side (via service/event, not a join).
import { sql } from 'drizzle-orm';
import {
  date,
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

export const notificationChannelEnum = pgEnum('notification_channel', [
  'push',
  'sms',
  'email',
  'inapp',
]);

export const notifications = pgTable(
  'notifications',
  {
    ...auditColumns,
    userId: uuid('user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    channel: notificationChannelEnum('channel').notNull(),
    template: text('template').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('queued'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [index('notifications_user_status_idx').on(t.userId, t.status)],
);

export const devices = pgTable(
  'devices',
  {
    ...auditColumns,
    userId: uuid('user_id').notNull(), // cross-context → identity.users.id
    platform: text('platform').notNull(),
    pushToken: text('push_token').notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('devices_push_token_uq').on(t.pushToken),
    index('devices_user_idx').on(t.userId),
  ],
);

export const referrals = pgTable(
  'referrals',
  {
    ...auditColumns,
    referrerUserId: uuid('referrer_user_id').notNull(), // cross-context → identity.users.id
    refereeUserId: uuid('referee_user_id'), // cross-context → identity.users.id (null until redeemed)
    code: text('code').notNull(),
    rewardStatus: text('reward_status').notNull().default('pending'),
  },
  (t) => [
    uniqueIndex('referrals_code_uq').on(t.code),
    index('referrals_referrer_idx').on(t.referrerUserId),
    // One referral code per referrer — makes GET /me/referral's find-or-create idempotent/race-safe.
    uniqueIndex('referrals_referrer_uq').on(t.referrerUserId),
  ],
);

export const learnerProgress = pgTable(
  'learner_progress',
  {
    ...auditColumns,
    learnerUserId: uuid('learner_user_id').notNull(), // cross-context → identity.users.id
    trackId: uuid('track_id'), // cross-context → catalogue.tracks.id (null = overall progress)
    streakDays: integer('streak_days').notNull().default(0),
    lastActiveOn: date('last_active_on'),
    predictedBand: numeric('predicted_band', { precision: 2, scale: 1 }), // score; null until assessed (Stage-2/AI)
    totals: jsonb('totals')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [index('learner_progress_learner_idx').on(t.learnerUserId)],
);

// Idempotency ledger for the progress handler: a completed session is applied to learner_progress
// at most once. The marker write (unique session_id) IS the dedup key, so an at-least-once
// redelivery of session.completed is a no-op (CLAUDE.md §10). session_id is cross-context (no FK; §7).
export const progressApplied = pgTable(
  'progress_applied',
  {
    ...auditColumns,
    sessionId: uuid('session_id').notNull(),
    learnerUserId: uuid('learner_user_id').notNull(),
  },
  (t) => [uniqueIndex('progress_applied_session_uq').on(t.sessionId)],
);
