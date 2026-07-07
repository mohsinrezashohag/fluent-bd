import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PaymentsModule } from '../payments/payments.module';
import { PlatformModule } from '../platform/platform.module';
import { AdminPayoutsController } from './admin-payouts.controller';
import { PayoutEarningsRepository } from './payout-earnings.repository';
import { PayoutRunService } from './payout-run.service';
import { PayoutsRepository } from './payouts.repository';
import { TutorPayoutsController } from './tutor-payouts.controller';

/**
 * Payouts context (CLAUDE.md §4; TD §2.8) — the money-out side. Owns payout_runs + payouts and
 * settles the tutor_earnings subledger. Depends on Payments for LedgerPostingService, Identity for
 * KycService, Platform for the OutboxService (transactional payout.created emit) + the staff RBAC
 * guards; the DisbursementProvider comes from the global ProvidersModule.
 */
@Module({
  imports: [PaymentsModule, IdentityModule, PlatformModule],
  controllers: [AdminPayoutsController, TutorPayoutsController],
  providers: [PayoutEarningsRepository, PayoutsRepository, PayoutRunService],
  exports: [PayoutRunService],
})
export class PayoutsModule {}
