// Matching context — tutor_availability, presence, favourites, bookings (CLAUDE.md §4; TD §2.4).
// All tutor/learner references are plain UUIDs → identity.users (no database FK; §7). `presence`
// is the durable mirror of the hot Redis presence data, one row per tutor.
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, metadataColumn, timestamps } from './_shared/columns';

export const availabilityKindEnum = pgEnum('availability_kind', ['online_now', 'slot']);
export const bookingStatusEnum = pgEnum('booking_status', [
  'booked',
  'cancelled',
  'completed',
  'no_show',
]);

export const tutorAvailability = pgTable(
  'tutor_availability',
  {
    ...auditColumns,
    tutorId: uuid('tutor_id').notNull(), // cross-context → identity (tutor user id); no DB FK (§7)
    kind: availabilityKindEnum('kind').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
  },
  (t) => [index('tutor_availability_tutor_idx').on(t.tutorId)],
);

export const presence = pgTable(
  'presence',
  {
    tutorId: uuid('tutor_id').primaryKey(), // one row per tutor; cross-context id, no DB FK (§7)
    isOnline: boolean('is_online').notNull().default(false),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    ...timestamps,
    ...metadataColumn,
  },
  (t) => [index('presence_is_online_idx').on(t.isOnline)],
);

export const favourites = pgTable(
  'favourites',
  {
    ...auditColumns,
    learnerUserId: uuid('learner_user_id').notNull(), // cross-context → identity.users.id (no DB FK; §7)
    tutorUserId: uuid('tutor_user_id').notNull(), // cross-context → identity.users.id
  },
  (t) => [
    uniqueIndex('favourites_learner_tutor_uq').on(t.learnerUserId, t.tutorUserId),
    index('favourites_tutor_idx').on(t.tutorUserId),
  ],
);

export const bookings = pgTable(
  'bookings',
  {
    ...auditColumns,
    learnerUserId: uuid('learner_user_id').notNull(), // cross-context → identity.users.id
    tutorUserId: uuid('tutor_user_id').notNull(), // cross-context → identity.users.id
    scheduledStart: timestamp('scheduled_start', { withTimezone: true }).notNull(),
    durationMin: integer('duration_min').notNull(),
    status: bookingStatusEnum('status').notNull().default('booked'),
  },
  (t) => [
    index('bookings_tutor_start_idx').on(t.tutorUserId, t.scheduledStart),
    index('bookings_learner_idx').on(t.learnerUserId),
  ],
);
