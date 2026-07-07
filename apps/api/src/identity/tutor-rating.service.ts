import { Injectable } from '@nestjs/common';
import type { DrizzleTx } from '../database/drizzle.types';
import { TutorProfilesRepository } from './tutor-profiles.repository';

/**
 * Identity's public interface for writing the cached tutor rating (TD §2.2). The rating is DERIVED
 * from `reviews` (sessions context), but the column lives on `tutor_profiles` (identity) — so the
 * sessions context recomputes the aggregate and pushes it through THIS service inside its transaction,
 * never writing tutor_profiles directly (CLAUDE.md §7).
 */
@Injectable()
export class TutorRatingService {
  constructor(private readonly profiles: TutorProfilesRepository) {}

  /** Set a tutor's cached rating_avg/rating_count within the caller's transaction (atomic with the
   *  review that triggered it). No-op if the user has no tutor profile. */
  async setRatingWithinTx(
    tx: DrizzleTx,
    tutorUserId: string,
    ratingAvg: string,
    ratingCount: number,
  ): Promise<void> {
    await this.profiles.setRatingWithinTx(tx, tutorUserId, { ratingAvg, ratingCount });
  }
}
