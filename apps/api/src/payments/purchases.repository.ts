import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { purchases } from '../database/schema';

export type PurchaseRow = typeof purchases.$inferSelect;

export interface CreatePurchaseInput {
  payerType: string;
  payerId: string;
  productId: string;
  paymentTransactionId: string;
  quantity: number;
  status: string;
}

/** Access to the `purchases` table (TD §2.7) — the record linking a paid transaction to the product
 *  bought and the entitlement it grants. */
@Injectable()
export class PurchasesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Insert the purchase with no entitlement yet (linked in a second step to satisfy the cyclic FK
   *  purchases.grants_entitlement_id ↔ entitlements.source_purchase_id). Returns the purchase id. */
  async createWithinTx(tx: DrizzleTx, input: CreatePurchaseInput): Promise<string> {
    const [row] = await tx
      .insert(purchases)
      .values({
        payerType: input.payerType,
        payerId: input.payerId,
        productId: input.productId,
        paymentTransactionId: input.paymentTransactionId,
        quantity: input.quantity,
        status: input.status,
      })
      .returning({ id: purchases.id });
    return row!.id;
  }

  async linkEntitlementWithinTx(
    tx: DrizzleTx,
    purchaseId: string,
    entitlementId: string,
  ): Promise<void> {
    await tx
      .update(purchases)
      .set({ grantsEntitlementId: entitlementId, updatedAt: new Date() })
      .where(eq(purchases.id, purchaseId));
  }

  /** Idempotency guard: a transaction fulfils a purchase at most once. */
  async findByPaymentTransaction(paymentTransactionId: string): Promise<PurchaseRow | null> {
    const [row] = await this.db
      .select()
      .from(purchases)
      .where(eq(purchases.paymentTransactionId, paymentTransactionId))
      .limit(1);
    return row ?? null;
  }
}
