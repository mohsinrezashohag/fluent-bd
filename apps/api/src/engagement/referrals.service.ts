import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ReferralsRepository, type ReferralRow } from './referrals.repository';
import { REWARD_STATUS } from './referrals.constants';

export interface ReferralView {
  code: string;
  rewardStatus: string;
  refereeUserId: string | null;
}

/**
 * Referrals (engagement, TD §2.10). A user has one shareable code; a new user redeems it, which only
 * LINKS them (status `redeemed`) — the bonus is granted later, when the referee's first lesson completes
 * (see ReferralRewardOnSessionCompletedHandler), so the money flow stays in the payments context (§7).
 * Redeem is guarded against self-referral and replay; the actual reward is idempotent on the ledger.
 */
@Injectable()
export class ReferralsService {
  constructor(private readonly referrals: ReferralsRepository) {}

  /** The caller's own referral code, creating it on first read (idempotent). */
  async getMyReferral(userId: string): Promise<ReferralView> {
    const row = await this.referrals.getOrCreateForReferrer(userId);
    return toView(row);
  }

  /** Redeem someone else's code as the referee. Links only — no bonus here (deferred to first lesson). */
  async redeem(refereeUserId: string, code: string): Promise<ReferralView> {
    const referral = await this.referrals.findByCode(code);
    if (!referral) {
      throw new NotFoundException({
        code: 'referral_not_found',
        message: 'Referral code not found.',
      });
    }
    if (referral.referrerUserId === refereeUserId) {
      throw new BadRequestException({
        code: 'self_referral',
        message: 'You cannot redeem your own referral code.',
      });
    }
    if (referral.rewardStatus !== REWARD_STATUS.PENDING || referral.refereeUserId) {
      throw new ConflictException({
        code: 'referral_already_redeemed',
        message: 'This referral code has already been redeemed.',
      });
    }
    // A user can be referred only once — across any code.
    const alreadyReferred = await this.referrals.findByReferee(refereeUserId);
    if (alreadyReferred) {
      throw new ConflictException({
        code: 'already_referred',
        message: 'You have already redeemed a referral code.',
      });
    }

    const redeemed = await this.referrals.markRedeemed(referral.id, refereeUserId);
    if (!redeemed) {
      // Lost the race to a concurrent redeem of the same code.
      throw new ConflictException({
        code: 'referral_already_redeemed',
        message: 'This referral code has already been redeemed.',
      });
    }
    return toView(redeemed);
  }
}

function toView(row: ReferralRow): ReferralView {
  return { code: row.code, rewardStatus: row.rewardStatus, refereeUserId: row.refereeUserId };
}
