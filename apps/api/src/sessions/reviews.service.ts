import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { TutorRatingService } from '../identity/tutor-rating.service';
import type { SubmitReviewDto } from './dto/submit-review.dto';
import { ReviewsRepository, type ReviewRow } from './reviews.repository';
import { SessionsRepository, type SessionRow } from './sessions.repository';
import { SESSION_STATUS } from './sessions.constants';

export interface ReviewView {
  id: string;
  sessionId: string;
  raterUserId: string;
  rateeUserId: string;
  score: number;
  text: string | null;
  createdAt: string;
}

export interface ReviewListResult {
  reviews: ReviewView[];
  nextCursor: string | null;
}

/**
 * Two-way session reviews + the tutor rating recompute (TD §2.5). A participant rates the OTHER
 * participant of a COMPLETED session, once. The rating lives on `tutor_profiles` (identity) but is
 * derived from `reviews` (sessions) — so the aggregate is recomputed here and written through
 * identity's TutorRatingService inside the same transaction, never a cross-context write (CLAUDE.md §7).
 */
@Injectable()
export class ReviewsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly reviews: ReviewsRepository,
    private readonly sessions: SessionsRepository,
    private readonly tutorRating: TutorRatingService,
  ) {}

  async submit(sessionId: string, raterUserId: string, dto: SubmitReviewDto): Promise<ReviewView> {
    const session = await this.sessions.findById(sessionId);
    if (!session) {
      throw new NotFoundException({ code: 'session_not_found', message: 'Session not found.' });
    }
    if (session.status !== SESSION_STATUS.COMPLETED) {
      throw new ConflictException({
        code: 'session_not_completed',
        message: 'Only a completed session can be reviewed.',
      });
    }

    const rateeUserId = counterpartOf(session, raterUserId);
    if (!rateeUserId) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: 'Only a participant of this session can review it.',
      });
    }

    return this.db.transaction(async (tx) => {
      const review = await this.reviews.createWithinTx(tx, {
        sessionId,
        raterUserId,
        rateeUserId,
        score: dto.score,
        text: dto.text,
      });
      if (!review) {
        throw new ConflictException({
          code: 'already_reviewed',
          message: 'You have already reviewed this session.',
        });
      }

      // Only a tutor ratee carries a cached rating; recompute it from reviews and push to identity.
      if (rateeUserId === session.tutorUserId) {
        const agg = await this.reviews.computeRatingWithinTx(tx, rateeUserId);
        await this.tutorRating.setRatingWithinTx(tx, rateeUserId, agg.ratingAvg, agg.ratingCount);
      }
      return toView(review);
    });
  }

  async listForTutor(
    tutorUserId: string,
    limit: number,
    cursor: string | null,
  ): Promise<ReviewListResult> {
    const page = await this.reviews.listForRatee(tutorUserId, limit, cursor);
    return { reviews: page.rows.map(toView), nextCursor: page.nextCursor };
  }
}

/** The other participant the rater is reviewing (learner↔tutor), or null if the rater isn't one. */
function counterpartOf(session: SessionRow, raterUserId: string): string | null {
  if (raterUserId === session.learnerUserId) return session.tutorUserId;
  if (raterUserId === session.tutorUserId) return session.learnerUserId;
  return null;
}

function toView(row: ReviewRow): ReviewView {
  return {
    id: row.id,
    sessionId: row.sessionId,
    raterUserId: row.raterUserId,
    rateeUserId: row.rateeUserId,
    score: row.score,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}
