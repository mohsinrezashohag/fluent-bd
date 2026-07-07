// Identity context — users, roles, profiles, tutor tracks/verifications, KYC (CLAUDE.md §4; TD
// §2.2–2.3). Columns pointing at the Catalogue context (market/track/goal/level/accent ids) are
// plain UUIDs with NO database FK — cross-context links resolve via the Catalogue service, never a
// schema-level join, so the contexts can split later (CLAUDE.md §7). This file does not import
// catalogue.ts by design.
import {
  boolean,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, metadataColumn, timestamps } from './_shared/columns';

export const userStatusEnum = pgEnum('user_status', ['active', 'suspended', 'deleted']);
// Coarse account role; fine-grained staff permissions live in the Platform RBAC tables.
export const userRoleEnum = pgEnum('user_role', ['learner', 'tutor', 'parent', 'staff']);
export const tutorStatusEnum = pgEnum('tutor_status', ['pending', 'verified', 'suspended']);
export const verificationKindEnum = pgEnum('verification_kind', ['certificate', 'assessment']);
export const verificationDecisionEnum = pgEnum('verification_decision', [
  'pending',
  'approved',
  'rejected',
]);
export const kycStatusEnum = pgEnum('kyc_status', ['pending', 'approved', 'rejected']);

export const users = pgTable(
  'users',
  {
    ...auditColumns,
    phone: text('phone').notNull(),
    email: text('email'),
    displayName: text('display_name'),
    locale: text('locale'), // resolved from market default language; no hardcoded default (§8)
    marketId: uuid('market_id'), // cross-context → catalogue.markets.id (no DB FK; §7)
    status: userStatusEnum('status').notNull().default('active'),
  },
  (t) => [uniqueIndex('users_phone_uq').on(t.phone)],
);

export const userRoles = pgTable(
  'user_roles',
  {
    ...auditColumns,
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id), // within identity
    role: userRoleEnum('role').notNull(),
  },
  (t) => [uniqueIndex('user_roles_user_role_uq').on(t.userId, t.role)],
);

export const learnerProfiles = pgTable('learner_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id), // 1:1 with users (PK = FK)
  primaryGoalId: uuid('primary_goal_id'), // cross-context → catalogue.goals.id (no DB FK; §7)
  selfLevelId: uuid('self_level_id'), // cross-context → catalogue.skill_levels.id
  targetTrackId: uuid('target_track_id'), // cross-context → catalogue.tracks.id
  parentUserId: uuid('parent_user_id').references(() => users.id), // within identity (kids)
  ...timestamps,
  ...metadataColumn,
});

export const tutorProfiles = pgTable(
  'tutor_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id), // 1:1 with users (PK = FK)
    status: tutorStatusEnum('status').notNull().default('pending'),
    headline: text('headline'),
    bio: text('bio'),
    accentId: uuid('accent_id'), // cross-context → catalogue.accents.id (no DB FK; §7)
    introVideoUrl: text('intro_video_url'),
    verifiedBand: numeric('verified_band', { precision: 2, scale: 1 }), // IELTS band; null until verified
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    kidsApproved: boolean('kids_approved').notNull().default(false), // gates Kids-track sessions (FR-TRUST-3)
    ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }).notNull().default('0'),
    ratingCount: integer('rating_count').notNull().default(0),
    ...timestamps,
    ...metadataColumn,
  },
  (t) => [index('tutor_profiles_status_idx').on(t.status)],
);

export const tutorTracks = pgTable(
  'tutor_tracks',
  {
    ...auditColumns,
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => tutorProfiles.userId), // within identity
    trackId: uuid('track_id').notNull(), // cross-context → catalogue.tracks.id (no DB FK; §7)
  },
  (t) => [
    uniqueIndex('tutor_tracks_tutor_track_uq').on(t.tutorId, t.trackId),
    index('tutor_tracks_track_idx').on(t.trackId),
  ],
);

export const tutorVerifications = pgTable(
  'tutor_verifications',
  {
    ...auditColumns,
    tutorId: uuid('tutor_id')
      .notNull()
      .references(() => tutorProfiles.userId),
    kind: verificationKindEnum('kind').notNull(),
    evidenceUrl: text('evidence_url'),
    aiBandEstimate: numeric('ai_band_estimate', { precision: 2, scale: 1 }), // Stage-2 (AI) slot; null in pilot
    reviewerUserId: uuid('reviewer_user_id').references(() => users.id),
    decision: verificationDecisionEnum('decision').notNull().default('pending'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    notes: text('notes'),
  },
  (t) => [index('tutor_verifications_tutor_idx').on(t.tutorId)],
);

export const kycRecords = pgTable(
  'kyc_records',
  {
    ...auditColumns,
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    docType: text('doc_type').notNull(),
    docRef: text('doc_ref').notNull(), // pointer to encrypted document; PII encrypted at rest (§10)
    status: kycStatusEnum('status').notNull().default('pending'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [index('kyc_records_user_idx').on(t.userId)],
);
