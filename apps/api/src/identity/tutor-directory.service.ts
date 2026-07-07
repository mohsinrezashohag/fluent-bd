import { Injectable } from '@nestjs/common';
import {
  TutorProfilesRepository,
  type DirectorySearchFilters,
  type TutorProfileRow,
} from './tutor-profiles.repository';

export type { DirectorySearchFilters } from './tutor-profiles.repository';

/** A verified tutor's public directory card (identity-owned data). Presence/favourites are added by
 *  the matching context — this carries only profile data (§7). */
export interface DirectoryTutor {
  userId: string;
  headline: string | null;
  bio: string | null;
  accentId: string | null;
  verifiedBand: string | null;
  kidsApproved: boolean;
  ratingAvg: string;
  ratingCount: number;
  introVideoUrl: string | null;
  trackIds: string[];
}

export interface DirectoryPage {
  tutors: DirectoryTutor[];
  nextCursor: string | null;
}

/**
 * Identity's public read interface for tutor discovery (TD §2.2). Returns VERIFIED tutors only, so the
 * matching context can build discovery/favourites without touching identity's tables (CLAUDE.md §7).
 */
@Injectable()
export class TutorDirectoryService {
  constructor(private readonly profiles: TutorProfilesRepository) {}

  async searchVerified(
    filters: DirectorySearchFilters,
    limit: number,
    cursor: string | null,
  ): Promise<DirectoryPage> {
    const page = await this.profiles.searchVerified(filters, limit, cursor);
    const tracks = await this.profiles.tracksFor(page.rows.map((r) => r.userId));
    return {
      tutors: page.rows.map((r) => toDirectory(r, tracks.get(r.userId) ?? [])),
      nextCursor: page.nextCursor,
    };
  }

  /** Verified tutors for a set of ids (favourites/booking enrichment), preserving the input order. */
  async getVerifiedByIds(ids: string[]): Promise<DirectoryTutor[]> {
    if (ids.length === 0) return [];
    const rows = await this.profiles.findVerifiedByIds(ids);
    const tracks = await this.profiles.tracksFor(rows.map((r) => r.userId));
    const byId = new Map(rows.map((r) => [r.userId, toDirectory(r, tracks.get(r.userId) ?? [])]));
    return ids.map((id) => byId.get(id)).filter((t): t is DirectoryTutor => t !== undefined);
  }

  isVerified(tutorId: string): Promise<boolean> {
    return this.profiles.isVerified(tutorId);
  }
}

function toDirectory(row: TutorProfileRow, trackIds: string[]): DirectoryTutor {
  return {
    userId: row.userId,
    headline: row.headline,
    bio: row.bio,
    accentId: row.accentId,
    verifiedBand: row.verifiedBand,
    kidsApproved: row.kidsApproved,
    ratingAvg: row.ratingAvg,
    ratingCount: row.ratingCount,
    introVideoUrl: row.introVideoUrl,
    trackIds,
  };
}
