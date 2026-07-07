import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { kycRecords } from '../database/schema';

export type KycRecordRow = typeof kycRecords.$inferSelect;

export interface CreateKycInput {
  userId: string;
  docType: string;
  docRef: string;
}

/**
 * Identity context's public KYC interface + table access for `kyc_records` (TD §2.2). Other contexts
 * (e.g. payouts) check KYC through this service rather than touching the table directly (§7). PII doc
 * pointers are stored encrypted/at-rest; reads are restricted to the owner or staff (§10).
 */
@Injectable()
export class KycService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** The user's most recent approved KYC record, or null. Tutor payouts are gated on this (§10). */
  async findApprovedKyc(userId: string): Promise<KycRecordRow | null> {
    const [row] = await this.db
      .select()
      .from(kycRecords)
      .where(
        and(
          eq(kycRecords.userId, userId),
          eq(kycRecords.status, 'approved'),
          isNull(kycRecords.deletedAt),
        ),
      )
      .orderBy(desc(kycRecords.reviewedAt))
      .limit(1);
    return row ?? null;
  }

  async create(input: CreateKycInput): Promise<KycRecordRow> {
    const [row] = await this.db
      .insert(kycRecords)
      .values({
        userId: input.userId,
        docType: input.docType,
        docRef: input.docRef,
        status: 'pending',
      })
      .returning();
    return row!;
  }

  async findById(id: string): Promise<KycRecordRow | null> {
    const [row] = await this.db
      .select()
      .from(kycRecords)
      .where(and(eq(kycRecords.id, id), isNull(kycRecords.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** The user's latest KYC record (for the owner's own restricted read). */
  async findLatestForUser(userId: string): Promise<KycRecordRow | null> {
    const [row] = await this.db
      .select()
      .from(kycRecords)
      .where(and(eq(kycRecords.userId, userId), isNull(kycRecords.deletedAt)))
      .orderBy(desc(kycRecords.createdAt))
      .limit(1);
    return row ?? null;
  }

  async listByStatus(status: 'pending' | 'approved' | 'rejected'): Promise<KycRecordRow[]> {
    return this.db
      .select()
      .from(kycRecords)
      .where(and(eq(kycRecords.status, status), isNull(kycRecords.deletedAt)))
      .orderBy(desc(kycRecords.createdAt));
  }

  async decideWithinTx(
    tx: DrizzleTx,
    id: string,
    input: { status: 'approved' | 'rejected'; reviewedBy: string },
  ): Promise<KycRecordRow> {
    const [row] = await tx
      .update(kycRecords)
      .set({
        status: input.status,
        reviewedBy: input.reviewedBy,
        reviewedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(kycRecords.id, id))
      .returning();
    return row!;
  }
}
