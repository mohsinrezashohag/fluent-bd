import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { tutorVerifications } from '../database/schema';

export type TutorVerificationRow = typeof tutorVerifications.$inferSelect;

export interface CreateVerificationInput {
  tutorId: string;
  kind: 'certificate' | 'assessment';
  evidenceUrl: string;
}

export interface DecideVerificationInput {
  decision: 'approved' | 'rejected';
  reviewerUserId: string;
  notes?: string | null;
}

/** Data access for `tutor_verifications` (identity context, TD §2.2). `ai_band_estimate` is a dormant
 *  Stage-2 slot — never populated in the pilot (no AI — CLAUDE.md §2). */
@Injectable()
export class TutorVerificationsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async create(input: CreateVerificationInput): Promise<TutorVerificationRow> {
    const [row] = await this.db
      .insert(tutorVerifications)
      .values({
        tutorId: input.tutorId,
        kind: input.kind,
        evidenceUrl: input.evidenceUrl,
        decision: 'pending',
        // aiBandEstimate intentionally left null — dormant AI slot (§2).
      })
      .returning();
    return row!;
  }

  async findById(id: string): Promise<TutorVerificationRow | null> {
    const [row] = await this.db
      .select()
      .from(tutorVerifications)
      .where(and(eq(tutorVerifications.id, id), isNull(tutorVerifications.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async listByDecision(
    decision: 'pending' | 'approved' | 'rejected',
  ): Promise<TutorVerificationRow[]> {
    return this.db
      .select()
      .from(tutorVerifications)
      .where(and(eq(tutorVerifications.decision, decision), isNull(tutorVerifications.deletedAt)))
      .orderBy(desc(tutorVerifications.createdAt));
  }

  async decideWithinTx(
    tx: DrizzleTx,
    id: string,
    input: DecideVerificationInput,
  ): Promise<TutorVerificationRow> {
    const [row] = await tx
      .update(tutorVerifications)
      .set({
        decision: input.decision,
        reviewerUserId: input.reviewerUserId,
        notes: input.notes ?? null,
        decidedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(tutorVerifications.id, id))
      .returning();
    return row!;
  }
}
