import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { invoiceLineItems, invoices, paymentTransactions } from '../database/schema';
import { ProductsService } from '../catalogue/products.service';
import { PAYMENT_PROVIDER } from '../providers/provider.tokens';
import type { PaymentProvider } from '../providers/payment/payment-provider.interface';
import { LedgerPostingService } from './ledger-posting.service';
import { ENTRY_TYPE, LEDGER_ACCOUNT, REF_TYPE } from './payments.constants';
import { PurchaseService } from './purchase.service';
import { SEAT_SUBSCRIPTION_TXN_KIND, SeatBillingService } from './seat-billing.service';
import { WalletsRepository } from './wallets.repository';

type PaymentTxnRow = typeof paymentTransactions.$inferSelect;

export interface TopupInitiation {
  redirectUrl: string;
  paymentTransactionId: string;
}

/**
 * Wallet top-up flow + the shared payment webhook (TD §2.11). `initiate` creates a payment_transaction
 * and returns the gateway redirect (no card data on our servers — §6.5). The webhook handler verifies
 * signature + replay (§6.7), then routes by product type: a `payg` product credits the wallet here
 * (debit gateway_clearing / credit user_wallet); a `pass`/`bundle` product is fulfilled by
 * PurchaseService (entitlement issued). Either way a paid receipt invoice is issued.
 */
@Injectable()
export class TopupService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(PAYMENT_PROVIDER) private readonly payment: PaymentProvider,
    private readonly products: ProductsService,
    private readonly posting: LedgerPostingService,
    private readonly wallets: WalletsRepository,
    private readonly purchase: PurchaseService,
    private readonly seatBilling: SeatBillingService,
  ) {}

  async initiate(
    userId: string,
    productId: string,
    idempotencyKey: string,
  ): Promise<TopupInitiation> {
    if (!idempotencyKey) {
      throw new BadRequestException({
        code: 'idempotency_key_required',
        message: 'Idempotency-Key header is required.',
      });
    }

    const product = await this.products.getProduct(productId);
    if (!product || !product.isActive) {
      throw new NotFoundException({ code: 'product_not_found', message: 'Product not found.' });
    }
    if (product.type !== 'payg') {
      throw new BadRequestException({
        code: 'product_not_topup',
        message: 'Only pay-as-you-go products top up the wallet.',
      });
    }

    const txn = await this.findOrCreateTransaction(
      userId,
      product.id,
      product.priceMinor,
      product.currency,
      idempotencyKey,
    );

    const checkout = await this.payment.initiateCheckout({
      reference: txn.id,
      amountMinor: txn.amountMinor,
      currency: txn.currency,
    });
    await this.db
      .update(paymentTransactions)
      .set({ aggregatorRef: checkout.providerRef })
      .where(eq(paymentTransactions.id, txn.id));

    return { redirectUrl: checkout.redirectUrl, paymentTransactionId: txn.id };
  }

  async handleWebhook(provider: string, rawBody: string, signatureHeader: string): Promise<void> {
    if (provider !== this.payment.name) {
      throw new NotFoundException({
        code: 'unknown_provider',
        message: `No payment provider "${provider}".`,
      });
    }
    // Signature + replay-window verification BEFORE anything is credited (§6.7). Throws on failure.
    const event = this.payment.verifyWebhook(rawBody, signatureHeader);

    const txn = await this.findTransaction(event.reference);
    if (!txn) {
      throw new NotFoundException({
        code: 'transaction_not_found',
        message: 'Unknown payment reference.',
      });
    }

    if (event.type === 'payment.failed') {
      await this.setStatus(txn.id, 'failed');
      return;
    }
    if (event.type !== 'payment.paid') return;

    // The signed event covers the amount; cross-check against the stored transaction as defence.
    if (event.amountMinor !== txn.amountMinor || event.currency !== txn.currency) {
      throw new UnprocessableEntityException({
        code: 'amount_mismatch',
        message: 'Webhook amount does not match the transaction.',
      });
    }
    // Org seat-subscription payment: recognise revenue + mark the invoice paid (no wallet; §6.4).
    const meta = (txn.metadata ?? {}) as { kind?: string; productId?: string };
    if (meta.kind === SEAT_SUBSCRIPTION_TXN_KIND) {
      await this.seatBilling.fulfillSeatSubscription(txn);
      await this.setStatus(txn.id, 'paid');
      return;
    }

    if (txn.payerType !== 'user') {
      throw new UnprocessableEntityException({
        code: 'unsupported_payer',
        message: 'Only user payments are supported.',
      });
    }

    // Route by product type: pack/pass → entitlement (PurchaseService); otherwise → wallet top-up.
    const productId = (txn.metadata as { productId?: string } | null)?.productId;
    const product = productId ? await this.products.getProduct(productId) : null;
    if (product && product.type !== 'payg') {
      await this.purchase.fulfillPurchase(txn, product);
    } else {
      await this.creditWallet(txn);
    }

    await this.setStatus(txn.id, 'paid');
    await this.issueReceipt(txn, product?.type ?? 'payg');
  }

  /** Top-up fulfilment: idempotent on the transaction — a replayed webhook re-posts with the same key
   *  → no double credit. */
  private async creditWallet(txn: PaymentTxnRow): Promise<void> {
    const wallet = await this.wallets.findOrCreate(txn.payerId, txn.currency);
    await this.posting.post({
      idempotencyKey: `topup:${txn.id}`,
      currency: txn.currency,
      entries: [
        {
          accountCode: LEDGER_ACCOUNT.GATEWAY_CLEARING,
          direction: 'debit',
          amountMinor: txn.amountMinor,
          entryType: ENTRY_TYPE.TOPUP,
          refType: REF_TYPE.PAYMENT_TRANSACTION,
          refId: txn.id,
        },
        {
          accountCode: LEDGER_ACCOUNT.USER_WALLET,
          direction: 'credit',
          amountMinor: txn.amountMinor,
          walletId: wallet.id,
          entryType: ENTRY_TYPE.TOPUP,
          refType: REF_TYPE.PAYMENT_TRANSACTION,
          refId: txn.id,
        },
      ],
    });
  }

  private async findOrCreateTransaction(
    userId: string,
    productId: string,
    amountMinor: number,
    currency: string,
    idempotencyKey: string,
  ): Promise<PaymentTxnRow> {
    const [created] = await this.db
      .insert(paymentTransactions)
      .values({
        payerType: 'user',
        payerId: userId,
        provider: this.payment.name,
        amountMinor,
        currency,
        status: 'initiated',
        idempotencyKey,
        // The webhook reads productId back to know how to fulfil (top-up vs which entitlement).
        metadata: { productId },
      })
      // The idempotency index is partial — the predicate must be repeated to match it.
      .onConflictDoNothing({
        target: paymentTransactions.idempotencyKey,
        where: sql`${paymentTransactions.idempotencyKey} is not null`,
      })
      .returning();
    if (created) return created;

    const [existing] = await this.db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.idempotencyKey, idempotencyKey))
      .limit(1);
    return existing!;
  }

  private async findTransaction(id: string): Promise<PaymentTxnRow | null> {
    const [row] = await this.db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, id))
      .limit(1);
    return row ?? null;
  }

  private async setStatus(id: string, status: string): Promise<void> {
    await this.db
      .update(paymentTransactions)
      .set({ status, webhookVerifiedAt: new Date() })
      .where(eq(paymentTransactions.id, id));
  }

  /** Idempotent: the receipt number is deterministic per transaction, so replays don't duplicate it.
   *  Used for both top-ups and pack/pass purchases (TD §2.7 — a paid receipt is an invoice). */
  private async issueReceipt(txn: PaymentTxnRow, productType: string): Promise<void> {
    const number = `RCPT-${txn.id}`;
    const now = new Date();
    const [invoice] = await this.db
      .insert(invoices)
      .values({
        payerType: 'user',
        payerId: txn.payerId,
        number,
        currency: txn.currency,
        subtotalMinor: txn.amountMinor,
        taxMinor: 0,
        totalMinor: txn.amountMinor,
        status: 'paid',
        issuedAt: now,
        paidAt: now,
      })
      .onConflictDoNothing({ target: invoices.number })
      .returning();
    if (!invoice) return; // receipt already issued (webhook replay)

    await this.db.insert(invoiceLineItems).values({
      invoiceId: invoice.id,
      description: productType === 'payg' ? 'Wallet top-up' : `Purchase (${productType})`,
      quantity: 1,
      unitPriceMinor: txn.amountMinor,
      amountMinor: txn.amountMinor,
    });
    await this.db
      .update(paymentTransactions)
      .set({ invoiceId: invoice.id })
      .where(eq(paymentTransactions.id, txn.id));
  }
}
