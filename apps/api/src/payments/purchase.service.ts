import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { paymentTransactions } from '../database/schema';
import { ProductsService, type ProductRow } from '../catalogue/products.service';
import { PAYMENT_PROVIDER } from '../providers/provider.tokens';
import type { PaymentProvider } from '../providers/payment/payment-provider.interface';
import { EntitlementsRepository } from './entitlements.repository';
import { LedgerPostingService } from './ledger-posting.service';
import {
  ENTITLEMENT_KIND,
  ENTRY_TYPE,
  LEDGER_ACCOUNT,
  PURCHASE_STATUS,
  REF_TYPE,
} from './payments.constants';
import { PurchasesRepository } from './purchases.repository';

type PaymentTxnRow = typeof paymentTransactions.$inferSelect;

export interface PurchaseInitiation {
  redirectUrl: string;
  paymentTransactionId: string;
}

const DEFAULT_PASS_DAYS = 30;

/**
 * Purchase flow for prepaid products (TD §2.7). `initiate` creates a payment_transaction for a
 * pack/pass product and returns the gateway redirect (no card data on our servers — §6.5).
 * `fulfillPurchase` runs after the signed webhook confirms payment: it idempotently posts the balanced
 * group (debit gateway_clearing / credit platform_revenue — see ENTITLEMENT_ACCOUNTING) and, atomically
 * via the onPosted hook, records the purchase and issues the entitlement to the buyer.
 */
@Injectable()
export class PurchaseService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(PAYMENT_PROVIDER) private readonly payment: PaymentProvider,
    private readonly products: ProductsService,
    private readonly posting: LedgerPostingService,
    private readonly entitlements: EntitlementsRepository,
    private readonly purchases: PurchasesRepository,
  ) {}

  async initiate(
    userId: string,
    productId: string,
    idempotencyKey: string,
  ): Promise<PurchaseInitiation> {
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
    if (product.type === 'payg') {
      throw new BadRequestException({
        code: 'product_not_purchasable',
        message: 'Pay-as-you-go products top up the wallet; use /payments/topup.',
      });
    }

    const txn = await this.findOrCreateTransaction(userId, product, idempotencyKey);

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

  /**
   * Fulfil a confirmed pack/pass payment: post the purchase ledger group and issue the entitlement,
   * atomically. Idempotent — a replayed webhook neither double-posts (post idempotency key) nor
   * double-issues (the post hook only runs once; guarded again by the existing-purchase fast path).
   */
  async fulfillPurchase(txn: PaymentTxnRow, product: ProductRow): Promise<void> {
    const existing = await this.purchases.findByPaymentTransaction(txn.id);
    if (existing) return; // already fulfilled

    const grant = entitlementGrant(product);

    await this.posting.post(
      {
        idempotencyKey: `purchase:${txn.id}`,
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
            // Prepaid gross recognised to platform_revenue (ENTITLEMENT_ACCOUNTING; pilot treatment).
            accountCode: LEDGER_ACCOUNT.PLATFORM_REVENUE,
            direction: 'credit',
            amountMinor: txn.amountMinor,
            entryType: ENTRY_TYPE.TOPUP,
            refType: REF_TYPE.PAYMENT_TRANSACTION,
            refId: txn.id,
          },
        ],
      },
      async (tx) => {
        // Insert purchase first (entitlement link null) then the entitlement, to satisfy the cyclic FK.
        const purchaseId = await this.purchases.createWithinTx(tx, {
          payerType: txn.payerType,
          payerId: txn.payerId,
          productId: product.id,
          paymentTransactionId: txn.id,
          quantity: 1,
          status: PURCHASE_STATUS.COMPLETED,
        });
        const entitlementId = await this.entitlements.issueWithinTx(tx, {
          ownerUserId: txn.payerId,
          kind: grant.kind,
          sourcePurchaseId: purchaseId,
          remainingUnits: grant.remainingUnits,
          expiresAt: grant.expiresAt,
        });
        await this.purchases.linkEntitlementWithinTx(tx, purchaseId, entitlementId);
      },
    );
  }

  private async findOrCreateTransaction(
    userId: string,
    product: ProductRow,
    idempotencyKey: string,
  ): Promise<PaymentTxnRow> {
    const [created] = await this.db
      .insert(paymentTransactions)
      .values({
        payerType: 'user',
        payerId: userId,
        provider: this.payment.name,
        amountMinor: product.priceMinor,
        currency: product.currency,
        status: 'initiated',
        idempotencyKey,
        // The webhook reads productId back to know how to fulfil (top-up vs which entitlement).
        metadata: { productId: product.id },
      })
      // The idempotency index is partial — repeat the predicate to match it.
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
}

interface EntitlementGrant {
  kind: string;
  remainingUnits: number | null;
  expiresAt: Date | null;
}

/** Map a product to the entitlement it grants. A `pass` grants time (expires_at); a `bundle` grants a
 *  lesson pack with a unit count. Pilot: bundle units come from `product.metadata.units` (production
 *  would model units as a first-class product column). */
function entitlementGrant(product: ProductRow): EntitlementGrant {
  if (product.type === 'pass') {
    const days = parsePeriodDays(product.period);
    return {
      kind: ENTITLEMENT_KIND.PASS,
      remainingUnits: null,
      expiresAt: new Date(Date.now() + days * 86_400_000),
    };
  }
  // bundle → lesson pack
  const units = readUnits(product);
  return { kind: ENTITLEMENT_KIND.LESSON_PACK, remainingUnits: units, expiresAt: null };
}

function parsePeriodDays(period: string | null): number {
  const match = period?.match(/^(\d+)d$/);
  return match ? Number(match[1]) : DEFAULT_PASS_DAYS;
}

function readUnits(product: ProductRow): number {
  const units = (product.metadata as { units?: number } | null)?.units;
  return typeof units === 'number' && units > 0 ? units : 1;
}
