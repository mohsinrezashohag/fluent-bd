import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PaymentsModule } from '../payments/payments.module';
import { PlatformModule } from '../platform/platform.module';
import { NotificationOnPayoutCreatedHandler } from './notification-on-payout-created.handler';
import { NotificationOnSessionCompletedHandler } from './notification-on-session-completed.handler';
import { NotificationsController } from './notifications.controller';
import { NotificationsRepository } from './notifications.repository';
import { NotificationsService } from './notifications.service';
import { ProgressController } from './progress.controller';
import { ProgressOnSessionCompletedHandler } from './progress-on-session-completed.handler';
import { ProgressRepository } from './progress.repository';
import { ProgressService } from './progress.service';
import { ReferralController } from './referral.controller';
import { ReferralRewardOnSessionCompletedHandler } from './referral-reward-on-session-completed.handler';
import { ReferralsRepository } from './referrals.repository';
import { ReferralsService } from './referrals.service';

/**
 * Engagement context (CLAUDE.md §4; TD §2.10) — notifications, referrals, gamification, progress.
 * Registers outbox handlers that turn `session.completed` events into learner notifications, progress
 * updates and referral rewards, and `payout.created` events into tutor notifications; exposes the
 * user-facing surfaces (notifications, progress, referrals). Imports PlatformModule for the
 * OutboxHandlerRegistry it self-registers with, IdentityModule for the auth guards, and PaymentsModule
 * for the BonusService that posts a referral reward to the ledger (§6/§7) — it never imports the
 * sessions or payouts contexts.
 */
@Module({
  imports: [PlatformModule, IdentityModule, PaymentsModule],
  controllers: [NotificationsController, ProgressController, ReferralController],
  providers: [
    NotificationOnSessionCompletedHandler,
    NotificationOnPayoutCreatedHandler,
    NotificationsRepository,
    NotificationsService,
    ProgressOnSessionCompletedHandler,
    ProgressRepository,
    ProgressService,
    ReferralsRepository,
    ReferralsService,
    ReferralRewardOnSessionCompletedHandler,
  ],
})
export class EngagementModule {}
