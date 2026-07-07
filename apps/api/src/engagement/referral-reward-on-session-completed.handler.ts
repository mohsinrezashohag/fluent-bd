import { Injectable, type OnModuleInit } from '@nestjs/common';
import { BonusService } from '../payments/bonus.service';
import type { OutboxEventRow, OutboxHandler } from '../platform/outbox-handler';
import { OutboxHandlerRegistry } from '../platform/outbox-handler.registry';
import { DEFAULT_CURRENCY, REFERRAL_REWARD_MINOR } from './referrals.constants';
import { ReferralsRepository } from './referrals.repository';

interface SessionCompletedPayload {
  learnerUserId?: string;
}

/**
 * The qualifying event for a referral reward (TD §2.10): the referee's first completed lesson. Engagement
 * subscribes to `session.completed` (never calling the sessions context, §7) and, if the lesson's learner
 * was referred and still awaiting their reward, asks the payments BonusService to credit the REFERRER's
 * wallet — the money flow stays inside payments (§6/§7). IDEMPOTENT: the bonus is keyed on the referral
 * (one credit ever) and the referral flips redeemed → granted in the SAME post transaction, so a re-
 * delivery (or the referee's later lessons) finds no `redeemed` referral and is a no-op (CLAUDE.md §10).
 */
@Injectable()
export class ReferralRewardOnSessionCompletedHandler implements OutboxHandler, OnModuleInit {
  readonly eventType = 'session.completed';

  constructor(
    private readonly referrals: ReferralsRepository,
    private readonly bonus: BonusService,
    private readonly registry: OutboxHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: OutboxEventRow): Promise<void> {
    const payload = (event.payload ?? {}) as SessionCompletedPayload;
    const refereeUserId = payload.learnerUserId;
    if (!refereeUserId) return; // no learner to attribute (e.g. a future AI/group session)

    const referral = await this.referrals.findRedeemedByReferee(refereeUserId);
    if (!referral) return; // not referred, or the reward was already granted — no-op

    await this.bonus.grantReferralBonus(
      {
        referrerUserId: referral.referrerUserId,
        referralId: referral.id,
        amountMinor: REFERRAL_REWARD_MINOR,
        currency: DEFAULT_CURRENCY,
      },
      // Flip redeemed → granted atomically with the bonus posting; skipped on an idempotent replay.
      (tx) => this.referrals.markGrantedWithinTx(tx, referral.id),
    );
  }
}
