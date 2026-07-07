import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { referrals } from '../database/schema';
import { REWARD_STATUS } from './referrals.constants';

export type ReferralRow = typeof referrals.$inferSelect;

// Unambiguous alphabet (no 0/O/1/I) for a share-friendly 8-char code.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

/** Data access for `referrals` (engagement context, §7). User ids are cross-context UUIDs (no FK). */
@Injectable()
export class ReferralsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findByCode(code: string): Promise<ReferralRow | null> {
    const [row] = await this.db
      .select()
      .from(referrals)
      .where(and(eq(referrals.code, code), isNull(referrals.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async findByReferrer(referrerUserId: string): Promise<ReferralRow | null> {
    const [row] = await this.db
      .select()
      .from(referrals)
      .where(and(eq(referrals.referrerUserId, referrerUserId), isNull(referrals.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async findByReferee(refereeUserId: string): Promise<ReferralRow | null> {
    const [row] = await this.db
      .select()
      .from(referrals)
      .where(and(eq(referrals.refereeUserId, refereeUserId), isNull(referrals.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Find or create the referrer's single code (unique on referrer_user_id → race-safe). */
  async getOrCreateForReferrer(referrerUserId: string): Promise<ReferralRow> {
    const existing = await this.findByReferrer(referrerUserId);
    if (existing) return existing;

    const [created] = await this.db
      .insert(referrals)
      .values({ referrerUserId, code: generateCode() })
      .onConflictDoNothing({ target: referrals.referrerUserId })
      .returning();
    // A concurrent insert won the race (or a code collision retried) — re-select by referrer.
    return created ?? (await this.findByReferrer(referrerUserId))!;
  }

  /** Link the referee and move pending → redeemed in one conditional UPDATE. Returns the row only if
   *  THIS call made the transition (anti-replay): a second redeem finds status≠pending and gets null. */
  async markRedeemed(referralId: string, refereeUserId: string): Promise<ReferralRow | null> {
    const [row] = await this.db
      .update(referrals)
      .set({
        refereeUserId,
        rewardStatus: REWARD_STATUS.REDEEMED,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(referrals.id, referralId),
          eq(referrals.rewardStatus, REWARD_STATUS.PENDING),
          isNull(referrals.deletedAt),
        ),
      )
      .returning();
    return row ?? null;
  }

  /** The referral a referee redeemed and that is still awaiting its reward (status = redeemed). */
  async findRedeemedByReferee(refereeUserId: string): Promise<ReferralRow | null> {
    const [row] = await this.db
      .select()
      .from(referrals)
      .where(
        and(
          eq(referrals.refereeUserId, refereeUserId),
          eq(referrals.rewardStatus, REWARD_STATUS.REDEEMED),
          isNull(referrals.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Flip redeemed → granted inside the bonus-posting tx so the reward + status commit atomically. */
  async markGrantedWithinTx(tx: DrizzleTx, referralId: string): Promise<void> {
    await tx
      .update(referrals)
      .set({ rewardStatus: REWARD_STATUS.GRANTED, updatedAt: new Date() })
      .where(eq(referrals.id, referralId));
  }
}

/** A random share-friendly code from `node:crypto` (no external dep; uniqueness backstopped by the
 *  `referrals_code_uq` index — a collision insert no-ops and re-selects). */
function generateCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return code;
}
