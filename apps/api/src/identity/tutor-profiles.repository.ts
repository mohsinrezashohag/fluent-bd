import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lt, or, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { tutorProfiles, tutorTracks } from '../database/schema';
import { decodeCursor, encodeCursor } from '../common/cursor';

export type TutorProfileRow = typeof tutorProfiles.$inferSelect;

export interface DirectorySearchFilters {
  trackId?: string;
  accentId?: string;
  minRating?: number;
  /** Restrict to this id set (e.g. the online-now tutors supplied by the matching context). */
  restrictToIds?: string[];
}

export interface VerifiedTutorPage {
  rows: TutorProfileRow[];
  nextCursor: string | null;
}

export interface CreateTutorProfileInput {
  userId: string;
  headline?: string | null;
  bio?: string | null;
  accentId?: string | null;
  introVideoUrl?: string | null;
}

export interface UpdateTutorProfileInput {
  headline?: string | null;
  bio?: string | null;
  accentId?: string | null;
  introVideoUrl?: string | null;
}

/** Data access for the identity context's tutor tables (`tutor_profiles`, `tutor_tracks`). Stays
 *  within identity — cross-context ids (accent, track) are plain UUIDs, validated via the Catalogue
 *  service, not a schema join (CLAUDE.md §7). */
@Injectable()
export class TutorProfilesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Create a new application — a tutor profile starts `pending` and is therefore not discoverable. */
  async createWithinTx(tx: DrizzleTx, input: CreateTutorProfileInput): Promise<TutorProfileRow> {
    const [row] = await tx
      .insert(tutorProfiles)
      .values({
        userId: input.userId,
        status: 'pending',
        headline: input.headline ?? null,
        bio: input.bio ?? null,
        accentId: input.accentId ?? null,
        introVideoUrl: input.introVideoUrl ?? null,
      })
      .returning();
    return row!;
  }

  async findByUserId(userId: string): Promise<TutorProfileRow | null> {
    const [row] = await this.db
      .select()
      .from(tutorProfiles)
      .where(and(eq(tutorProfiles.userId, userId), isNull(tutorProfiles.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async updateWithinTx(
    tx: DrizzleTx,
    userId: string,
    input: UpdateTutorProfileInput,
  ): Promise<TutorProfileRow> {
    const patch: Partial<typeof tutorProfiles.$inferInsert> = { updatedAt: new Date() };
    if (input.headline !== undefined) patch.headline = input.headline;
    if (input.bio !== undefined) patch.bio = input.bio;
    if (input.accentId !== undefined) patch.accentId = input.accentId;
    if (input.introVideoUrl !== undefined) patch.introVideoUrl = input.introVideoUrl;
    const [row] = await tx
      .update(tutorProfiles)
      .set(patch)
      .where(eq(tutorProfiles.userId, userId))
      .returning();
    return row!;
  }

  /** Set the cached rating projection (recomputed from reviews by the sessions context, §7). */
  async setRatingWithinTx(
    tx: DrizzleTx,
    userId: string,
    input: { ratingAvg: string; ratingCount: number },
  ): Promise<TutorProfileRow | null> {
    const [row] = await tx
      .update(tutorProfiles)
      .set({
        ratingAvg: input.ratingAvg,
        ratingCount: input.ratingCount,
        updatedAt: new Date(),
      })
      .where(eq(tutorProfiles.userId, userId))
      .returning();
    return row ?? null;
  }

  /** Flip a tutor to `verified` and stamp the band + kids gate — the discoverability gate (§2). */
  async verifyWithinTx(
    tx: DrizzleTx,
    userId: string,
    input: { verifiedBand: string | null; kidsApproved: boolean },
  ): Promise<TutorProfileRow> {
    const [row] = await tx
      .update(tutorProfiles)
      .set({
        status: 'verified',
        verifiedBand: input.verifiedBand,
        kidsApproved: input.kidsApproved,
        verifiedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(tutorProfiles.userId, userId))
      .returning();
    return row!;
  }

  async listTracks(tutorId: string): Promise<string[]> {
    const rows = await this.db
      .select({ trackId: tutorTracks.trackId })
      .from(tutorTracks)
      .where(and(eq(tutorTracks.tutorId, tutorId), isNull(tutorTracks.deletedAt)));
    return rows.map((r) => r.trackId);
  }

  /** Replace the tutor's taught tracks with exactly `trackIds` (hard delete + insert in one tx). */
  async replaceTracksWithinTx(tx: DrizzleTx, tutorId: string, trackIds: string[]): Promise<void> {
    await tx.delete(tutorTracks).where(eq(tutorTracks.tutorId, tutorId));
    if (trackIds.length > 0) {
      await tx.insert(tutorTracks).values(trackIds.map((trackId) => ({ tutorId, trackId })));
    }
  }

  /** The discoverable set: only `verified` tutors surface in learner-facing discovery. Pending and
   *  suspended profiles are excluded — proving a new application is not discoverable. */
  async listVerifiedTutorIds(): Promise<string[]> {
    const rows = await this.db
      .select({ userId: tutorProfiles.userId })
      .from(tutorProfiles)
      .where(and(eq(tutorProfiles.status, 'verified'), isNull(tutorProfiles.deletedAt)));
    return rows.map((r) => r.userId);
  }

  /**
   * Discovery query (identity-owned read for the matching context, §7). Returns VERIFIED tutors only,
   * filtered by track/accent/min-rating (and an optional id restriction), ordered by rating desc then
   * id, keyset-paginated. The track filter is an in-context subquery on tutor_tracks — never a
   * cross-context join.
   */
  async searchVerified(
    filters: DirectorySearchFilters,
    limit: number,
    cursor: string | null,
  ): Promise<VerifiedTutorPage> {
    if (filters.restrictToIds && filters.restrictToIds.length === 0) {
      return { rows: [], nextCursor: null };
    }

    const conditions: SQL[] = [
      eq(tutorProfiles.status, 'verified'),
      isNull(tutorProfiles.deletedAt),
    ];
    if (filters.accentId) conditions.push(eq(tutorProfiles.accentId, filters.accentId));
    if (filters.minRating !== undefined) {
      conditions.push(gte(tutorProfiles.ratingAvg, String(filters.minRating)));
    }
    if (filters.restrictToIds) {
      conditions.push(inArray(tutorProfiles.userId, filters.restrictToIds));
    }
    if (filters.trackId) {
      conditions.push(
        inArray(
          tutorProfiles.userId,
          this.db
            .select({ id: tutorTracks.tutorId })
            .from(tutorTracks)
            .where(and(eq(tutorTracks.trackId, filters.trackId), isNull(tutorTracks.deletedAt))),
        ),
      );
    }

    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [rating, userId] = decoded;
      // Keyset for (rating DESC, userId DESC): the next page is strictly "smaller".
      conditions.push(
        or(
          lt(tutorProfiles.ratingAvg, rating!),
          and(eq(tutorProfiles.ratingAvg, rating!), lt(tutorProfiles.userId, userId!)),
        )!,
      );
    }

    const rows = await this.db
      .select()
      .from(tutorProfiles)
      .where(and(...conditions))
      .orderBy(desc(tutorProfiles.ratingAvg), desc(tutorProfiles.userId))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor = hasMore && last ? encodeCursor([last.ratingAvg, last.userId]) : null;
    return { rows: page, nextCursor };
  }

  async findVerifiedByIds(ids: string[]): Promise<TutorProfileRow[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(tutorProfiles)
      .where(
        and(
          inArray(tutorProfiles.userId, ids),
          eq(tutorProfiles.status, 'verified'),
          isNull(tutorProfiles.deletedAt),
        ),
      );
  }

  async isVerified(tutorId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ userId: tutorProfiles.userId })
      .from(tutorProfiles)
      .where(
        and(
          eq(tutorProfiles.userId, tutorId),
          eq(tutorProfiles.status, 'verified'),
          isNull(tutorProfiles.deletedAt),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** Tracks for a set of tutors in one query, grouped by tutor id (avoids N+1 in discovery). */
  async tracksFor(tutorIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (tutorIds.length === 0) return map;
    const rows = await this.db
      .select({ tutorId: tutorTracks.tutorId, trackId: tutorTracks.trackId })
      .from(tutorTracks)
      .where(and(inArray(tutorTracks.tutorId, tutorIds), isNull(tutorTracks.deletedAt)));
    for (const r of rows) {
      const list = map.get(r.tutorId) ?? [];
      list.push(r.trackId);
      map.set(r.tutorId, list);
    }
    return map;
  }
}
