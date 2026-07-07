import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { accents, tracks } from '../database/schema';

export type TrackRow = typeof tracks.$inferSelect;
export type AccentRow = typeof accents.$inferSelect;

/**
 * Catalogue context's public read interface for tracks/accents. Other contexts (e.g. identity tutor
 * onboarding) validate cross-context references through THIS service rather than querying the
 * catalogue tables directly, preserving bounded-context boundaries (CLAUDE.md §7).
 */
@Injectable()
export class CatalogueService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** True if an active (non-deleted) track exists for the id. */
  async trackExists(trackId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.id, trackId), isNull(tracks.deletedAt)))
      .limit(1);
    return row !== undefined;
  }

  /** True if an accent exists for the id. */
  async accentExists(accentId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: accents.id })
      .from(accents)
      .where(and(eq(accents.id, accentId), isNull(accents.deletedAt)))
      .limit(1);
    return row !== undefined;
  }

  /** All non-deleted tracks, alphabetical — for the learner discovery filter (read-only). */
  async listTracks(): Promise<TrackRow[]> {
    return this.db.select().from(tracks).where(isNull(tracks.deletedAt)).orderBy(asc(tracks.name));
  }

  /** All non-deleted accents, alphabetical — for the learner discovery filter (read-only). */
  async listAccents(): Promise<AccentRow[]> {
    return this.db
      .select()
      .from(accents)
      .where(isNull(accents.deletedAt))
      .orderBy(asc(accents.label));
  }
}
