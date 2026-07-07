import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { favourites } from '../database/schema';

/** Data access for `favourites` (matching context). Learner/tutor ids are cross-context user ids
 *  (no DB FK; §7). */
@Injectable()
export class FavouritesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Idempotent add (unique on learner+tutor). */
  async add(learnerUserId: string, tutorUserId: string): Promise<void> {
    await this.db
      .insert(favourites)
      .values({ learnerUserId, tutorUserId })
      .onConflictDoNothing({ target: [favourites.learnerUserId, favourites.tutorUserId] });
  }

  async remove(learnerUserId: string, tutorUserId: string): Promise<void> {
    await this.db
      .delete(favourites)
      .where(
        and(eq(favourites.learnerUserId, learnerUserId), eq(favourites.tutorUserId, tutorUserId)),
      );
  }

  /** The learner's favourite tutor ids, most-recently-added first. */
  async listTutorIds(learnerUserId: string): Promise<string[]> {
    const rows = await this.db
      .select({ tutorUserId: favourites.tutorUserId })
      .from(favourites)
      .where(and(eq(favourites.learnerUserId, learnerUserId), isNull(favourites.deletedAt)))
      .orderBy(desc(favourites.createdAt));
    return rows.map((r) => r.tutorUserId);
  }
}
