import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { reviews } from '../database/schema';
import { decodeCursor, encodeCursor } from '../common/cursor';

export type ReviewRow = typeof reviews.$inferSelect;

export interface CreateReviewInput {
  sessionId: string;
  raterUserId: string;
  rateeUserId: string;
  score: number;
  text?: string | null;
}

export interface RatingAggregate {
  ratingAvg: string; // numeric(3,2) as a string, e.g. "4.33"
  ratingCount: number;
}

export interface ReviewPage {
  rows: ReviewRow[];
  nextCursor: string | null;
}

/** Data access for `reviews` (sessions context, TD §2.5). Rater/ratee are cross-context user ids
 *  (no DB FK; §7). Uniqueness of (session, rater) is enforced by `reviews_session_rater_uq`. */
@Injectable()
export class ReviewsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Insert a review; returns null if this rater already reviewed this session (unique conflict). */
  async createWithinTx(tx: DrizzleTx, input: CreateReviewInput): Promise<ReviewRow | null> {
    const [row] = await tx
      .insert(reviews)
      .values({
        sessionId: input.sessionId,
        raterUserId: input.raterUserId,
        rateeUserId: input.rateeUserId,
        score: input.score,
        text: input.text ?? null,
      })
      .onConflictDoNothing({ target: [reviews.sessionId, reviews.raterUserId] })
      .returning();
    return row ?? null;
  }

  /** Recompute a ratee's rating aggregate from all their (non-deleted) reviews. */
  async computeRatingWithinTx(tx: DrizzleTx, rateeUserId: string): Promise<RatingAggregate> {
    const [agg] = await tx
      .select({
        count: count(),
        avg: sql<string>`coalesce(avg(${reviews.score}), 0)`,
      })
      .from(reviews)
      .where(and(eq(reviews.rateeUserId, rateeUserId), isNull(reviews.deletedAt)));
    return { ratingAvg: Number(agg?.avg ?? 0).toFixed(2), ratingCount: Number(agg?.count ?? 0) };
  }

  /** A ratee's received reviews, newest first, keyset-paginated. */
  async listForRatee(
    rateeUserId: string,
    limit: number,
    cursor: string | null,
  ): Promise<ReviewPage> {
    const conditions: SQL[] = [eq(reviews.rateeUserId, rateeUserId), isNull(reviews.deletedAt)];
    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(reviews.createdAt, at), and(eq(reviews.createdAt, at), lt(reviews.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(reviews)
      .where(and(...conditions))
      .orderBy(desc(reviews.createdAt), desc(reviews.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }
}
