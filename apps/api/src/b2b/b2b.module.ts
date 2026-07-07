import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PaymentsModule } from '../payments/payments.module';
import { SEAT_ELIGIBILITY } from '../payments/seat-eligibility.port';
import { PlatformModule } from '../platform/platform.module';
import { OrgSeatEligibilityProvider } from './org-seat-eligibility.provider';
import { OrganizationsRepository } from './organizations.repository';
import { OrganizationsService } from './organizations.service';
import { OrgsController } from './orgs.controller';
import { SeatSubscriptionPaidHandler } from './seat-subscription-paid.handler';
import { SubscriptionsService } from './subscriptions.service';

/**
 * B2B context (CLAUDE.md §4; TD §2.7/§2.9) — organizations, members, and seat subscriptions. Per-org
 * authorization (not a global role, §7). Imports IdentityModule (auth guards), PaymentsModule (the
 * exported SeatBillingService for invoicing/seat release), and PlatformModule (the outbox registry for
 * the subscription-activated handler). It implements the payments `SeatEligibilityPort` and is `@Global`
 * so payments resolves `SEAT_ELIGIBILITY` at lesson-charge time WITHOUT importing B2B — breaking the
 * otherwise-circular dependency (payments never imports b2b).
 */
@Global()
@Module({
  imports: [IdentityModule, PaymentsModule, PlatformModule],
  controllers: [OrgsController],
  providers: [
    OrganizationsRepository,
    OrganizationsService,
    SubscriptionsService,
    OrgSeatEligibilityProvider,
    { provide: SEAT_ELIGIBILITY, useExisting: OrgSeatEligibilityProvider },
    SeatSubscriptionPaidHandler,
  ],
  exports: [SEAT_ELIGIBILITY],
})
export class B2bModule {}
