import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { learnerProgress, progressApplied } from '../database/schema';
import { nextStreak, toDateStr } from './progress.util';

export type ProgressRow = typeof learnerProgress.$inferSelect;

export interface Totals {
  lessons: number;
  minutes: number;
}

/** Data access for `learner_progress` + the `progress_applied` dedup ledger (engagement context, §7). */
@Injectable()
export class ProgressRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Record that a session has been applied; returns true only if it's NEW (the dedup gate). */
  async markAppliedWithinTx(
    tx: DrizzleTx,
    sessionId: string,
    learnerUserId: string,
  ): Promise<boolean> {
    const rows = await tx
      .insert(progressApplied)
      .values({ sessionId, learnerUserId })
      .onConflictDoNothing({ target: progressApplied.sessionId })
      .returning({ id: progressApplied.id });
    return rows.length > 0;
  }

  /** Advance the learner's OVERALL row (track null): streak + totals + last_active_on. */
  async bumpOverallWithinTx(
    tx: DrizzleTx,
    learnerUserId: string,
    activityDate: string,
    minutes: number,
  ): Promise<void> {
    const [row] = await tx
      .select()
      .from(learnerProgress)
      .where(
        and(
          eq(learnerProgress.learnerUserId, learnerUserId),
          isNull(learnerProgress.trackId),
          isNull(learnerProgress.deletedAt),
        ),
      )
      .limit(1);

    if (!row) {
      await tx.insert(learnerProgress).values({
        learnerUserId,
        trackId: null,
        streakDays: 1,
        lastActiveOn: activityDate,
        totals: { lessons: 1, minutes },
      });
      return;
    }

    const { streak, lastActive } = nextStreak(
      toDateStr(row.lastActiveOn),
      activityDate,
      row.streakDays,
    );
    await tx
      .update(learnerProgress)
      .set({
        streakDays: streak,
        lastActiveOn: lastActive,
        totals: addTotals(row.totals, minutes),
        updatedAt: new Date(),
      })
      .where(eq(learnerProgress.id, row.id));
  }

  /** Advance the learner's PER-TRACK row: totals + last_active_on (no streak — that's learner-level). */
  async bumpTrackWithinTx(
    tx: DrizzleTx,
    learnerUserId: string,
    trackId: string,
    activityDate: string,
    minutes: number,
  ): Promise<void> {
    const [row] = await tx
      .select()
      .from(learnerProgress)
      .where(
        and(
          eq(learnerProgress.learnerUserId, learnerUserId),
          eq(learnerProgress.trackId, trackId),
          isNull(learnerProgress.deletedAt),
        ),
      )
      .limit(1);

    if (!row) {
      await tx.insert(learnerProgress).values({
        learnerUserId,
        trackId,
        lastActiveOn: activityDate,
        totals: { lessons: 1, minutes },
      });
      return;
    }

    await tx
      .update(learnerProgress)
      .set({
        lastActiveOn: activityDate,
        totals: addTotals(row.totals, minutes),
        updatedAt: new Date(),
      })
      .where(eq(learnerProgress.id, row.id));
  }

  async getOverall(learnerUserId: string): Promise<ProgressRow | null> {
    const [row] = await this.db
      .select()
      .from(learnerProgress)
      .where(
        and(
          eq(learnerProgress.learnerUserId, learnerUserId),
          isNull(learnerProgress.trackId),
          isNull(learnerProgress.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listTracks(learnerUserId: string): Promise<ProgressRow[]> {
    return this.db
      .select()
      .from(learnerProgress)
      .where(
        and(
          eq(learnerProgress.learnerUserId, learnerUserId),
          isNotNull(learnerProgress.trackId),
          isNull(learnerProgress.deletedAt),
        ),
      );
  }
}

/** Read totals from the jsonb column and add one lesson + `minutes`. */
function addTotals(current: unknown, minutes: number): Totals {
  const t = (current ?? {}) as Partial<Totals>;
  return { lessons: (t.lessons ?? 0) + 1, minutes: (t.minutes ?? 0) + minutes };
}

export function readTotals(current: unknown): Totals {
  const t = (current ?? {}) as Partial<Totals>;
  return { lessons: t.lessons ?? 0, minutes: t.minutes ?? 0 };
}
