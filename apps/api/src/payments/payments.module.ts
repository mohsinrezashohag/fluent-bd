import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { IdentityModule } from '../identity/identity.module';
import { PlatformModule } from '../platform/platform.module';
import { BonusService } from './bonus.service';
import { EarningsRepository } from './earnings.repository';
import { EntitlementsRepository } from './entitlements.repository';
import { InvoicesRepository } from './invoices.repository';
import { LedgerPostingService } from './ledger-posting.service';
import { LessonChargeService } from './lesson-charge.service';
import { MeEntitlementsController } from './me-entitlements.controller';
import { PaymentsController } from './payments.controller';
import { PurchaseService } from './purchase.service';
import { PurchasesController } from './purchases.controller';
import { PurchasesRepository } from './purchases.repository';
import { ReceiptsController } from './receipts.controller';
import { RefundService } from './refund.service';
import { SeatBillingService } from './seat-billing.service';
import { TopupService } from './topup.service';
import { WalletController } from './wallet.controller';
import { WalletsRepository } from './wallets.repository';
import { WebhooksController } from './webhooks.controller';

/**
 * Payments context (CLAUDE.md §6 / TD §2.7). Owns wallets, the ledger, transactions, and invoices.
 * Depends on the Catalogue context only via its public ProductsService (§7) and on Identity for the
 * auth guards. Exports LedgerPostingService — the single primitive other contexts use to move money.
 */
@Module({
  imports: [CatalogueModule, IdentityModule, PlatformModule],
  controllers: [
    WalletController,
    PaymentsController,
    PurchasesController,
    WebhooksController,
    MeEntitlementsController,
    ReceiptsController,
  ],
  providers: [
    LedgerPostingService,
    WalletsRepository,
    EntitlementsRepository,
    EarningsRepository,
    PurchasesRepository,
    InvoicesRepository,
    TopupService,
    PurchaseService,
    LessonChargeService,
    RefundService,
    BonusService,
    SeatBillingService,
  ],
  exports: [
    LedgerPostingService,
    LessonChargeService,
    RefundService,
    PurchaseService,
    BonusService,
    SeatBillingService,
  ],
})
export class PaymentsModule {}
