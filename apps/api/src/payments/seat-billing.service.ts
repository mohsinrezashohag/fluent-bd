import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB } from '../database/drizzle.types';
import { paymentTransactions } from '../database/schema';
import { OutboxService } from '../platform/outbox.service';
import { PAYMENT_PROVIDER } from '../providers/provider.tokens';
import type { PaymentProvider } from '../providers/payment/payment-provider.interface';
import { EntitlementsRepository } from './entitlements.repository';
import { InvoicesRepository, type InvoiceRow } from './invoices.repository';
import { LedgerPostingService } from './ledger-posting.service';
import { ENTRY_TYPE, LEDGER_ACCOUNT, REF_TYPE } from './payments.constants';

/** payment_transactions.metadata.kind tag the webhook routes on for org seat-subscription payments. */
export const SEAT_SUBSCRIPTION_TXN_KIND = 'seat_subscription';

type PaymentTxnRow = typeof paymentTransactions.$inferSelect;

interface SeatSubscriptionTxnMeta {
  kind?: string;
  orgSubscriptionId?: string;
  invoiceId?: string;
}

export interface OpenSeatInvoiceInput {
  orgId: string;
  orgSubscriptionId: string;
  seats: number;
  unitPriceMinor: number;
  currency: string;
  planLabel: string;
}

export interface OpenSeatInvoiceResult {
  invoiceId: string;
  paymentTransactionId: string;
  redirectUrl: string;
  totalMinor: number;
}

export interface InvoiceView {
  id: string;
  number: string;
  payerType: string;
  payerId: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: string;
  issuedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface InvoiceDetailView extends InvoiceView {
  lineItems: {
    description: string;
    quantity: number;
    unitPriceMinor: number;
    amountMinor: number;
  }[];
}

export interface InvoiceListResult {
  invoices: InvoiceView[];
  nextCursor: string | null;
}

/**
 * B2B seat-subscription money flow (TD §2.7/§2.9) — the payments-owned service B2B calls to bill an org.
 * Opening a subscription issues an `organization` invoice + a payment_transaction (the org has no wallet
 * — it pays per invoice, §6.4). The existing signed webhook routes the paid transaction back to
 * `fulfillSeatSubscription`, which recognises the proceeds to platform_revenue (ENTITLEMENT_ACCOUNTING
 * purchase rule), marks the invoice paid, and emits `org_subscription.paid` — all balanced and
 * idempotent per invoice (§6). Seats themselves are claimed lazily at lesson time (capacity model).
 */
@Injectable()
export class SeatBillingService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(PAYMENT_PROVIDER) private readonly payment: PaymentProvider,
    private readonly posting: LedgerPostingService,
    private readonly invoices: InvoicesRepository,
    private readonly entitlements: EntitlementsRepository,
    private readonly outbox: OutboxService,
  ) {}

  /** Issue the invoice + payment transaction for a seat subscription and return the gateway redirect. */
  async openSeatSubscriptionInvoice(input: OpenSeatInvoiceInput): Promise<OpenSeatInvoiceResult> {
    const totalMinor = input.seats * input.unitPriceMinor;
    const number = `INV-${input.orgSubscriptionId}`;

    const { invoiceId, paymentTransactionId } = await this.db.transaction(async (tx) => {
      const { invoice } = await this.invoices.createWithLineItemsWithinTx(tx, {
        payerType: 'organization',
        payerId: input.orgId,
        number,
        currency: input.currency,
        subtotalMinor: totalMinor,
        taxMinor: 0, // no VAT at pilot launch (TD §5.8) — flagged
        totalMinor,
        status: 'issued',
        issuedAt: new Date(),
        lineItems: [
          {
            description: `${input.planLabel} — ${input.seats} seat(s)`,
            quantity: input.seats,
            unitPriceMinor: input.unitPriceMinor,
            amountMinor: totalMinor,
          },
        ],
      });

      const [createdTxn] = await tx
        .insert(paymentTransactions)
        .values({
          payerType: 'organization',
          payerId: input.orgId,
          provider: this.payment.name,
          amountMinor: totalMinor,
          currency: input.currency,
          status: 'initiated',
          invoiceId: invoice.id,
          idempotencyKey: `sub:${input.orgSubscriptionId}`,
          metadata: {
            kind: SEAT_SUBSCRIPTION_TXN_KIND,
            orgSubscriptionId: input.orgSubscriptionId,
            invoiceId: invoice.id,
          },
        })
        .onConflictDoNothing({
          target: paymentTransactions.idempotencyKey,
          where: eq(paymentTransactions.idempotencyKey, `sub:${input.orgSubscriptionId}`),
        })
        .returning();

      let txn = createdTxn;
      if (!txn) {
        const [existing] = await tx
          .select()
          .from(paymentTransactions)
          .where(eq(paymentTransactions.idempotencyKey, `sub:${input.orgSubscriptionId}`))
          .limit(1);
        txn = existing!;
      }
      return { invoiceId: invoice.id, paymentTransactionId: txn.id };
    });

    const checkout = await this.payment.initiateCheckout({
      reference: paymentTransactionId,
      amountMinor: totalMinor,
      currency: input.currency,
      description: `${input.planLabel} seats`,
    });
    await this.db
      .update(paymentTransactions)
      .set({ aggregatorRef: checkout.providerRef })
      .where(eq(paymentTransactions.id, paymentTransactionId));

    return { invoiceId, paymentTransactionId, redirectUrl: checkout.redirectUrl, totalMinor };
  }

  /** Webhook fulfilment: recognise revenue, mark the invoice paid, and emit the activation event.
   *  Idempotent per invoice — a replayed webhook re-posts with the same ledger key and is a no-op. */
  async fulfillSeatSubscription(txn: PaymentTxnRow): Promise<void> {
    const meta = (txn.metadata ?? {}) as SeatSubscriptionTxnMeta;
    const orgSubscriptionId = meta.orgSubscriptionId;
    const invoiceId = meta.invoiceId;
    if (!orgSubscriptionId || !invoiceId) return; // not a seat-subscription payment

    const ref = {
      entryType: ENTRY_TYPE.TOPUP,
      refType: REF_TYPE.ORG_SUBSCRIPTION,
      refId: orgSubscriptionId,
    };
    await this.posting.post(
      {
        idempotencyKey: `seat_subscription:${invoiceId}`,
        currency: txn.currency,
        entries: [
          {
            accountCode: LEDGER_ACCOUNT.GATEWAY_CLEARING,
            direction: 'debit',
            amountMinor: txn.amountMinor,
            ...ref,
          },
          {
            // Prepaid proceeds recognised to platform_revenue (ENTITLEMENT_ACCOUNTING purchase rule).
            accountCode: LEDGER_ACCOUNT.PLATFORM_REVENUE,
            direction: 'credit',
            amountMinor: txn.amountMinor,
            ...ref,
          },
        ],
      },
      async (tx) => {
        await this.invoices.markPaidWithinTx(tx, invoiceId);
        await this.outbox.writeWithinTx(tx, {
          aggregateType: 'org_subscription',
          aggregateId: orgSubscriptionId,
          eventType: 'org_subscription.paid',
          payload: { orgSubscriptionId, invoiceId, paymentTransactionId: txn.id },
        });
      },
    );
  }

  /** Release a member's seat (called by B2B when they leave the org) so capacity frees up. */
  async releaseSeat(orgSubscriptionId: string, userId: string): Promise<void> {
    await this.entitlements.releaseSeat(orgSubscriptionId, userId);
  }

  async listOrgInvoices(
    orgId: string,
    limit: number,
    cursor: string | null,
  ): Promise<InvoiceListResult> {
    const page = await this.invoices.listByPayer('organization', orgId, limit, cursor);
    return { invoices: page.rows.map(toInvoiceView), nextCursor: page.nextCursor };
  }

  async getOrgInvoice(orgId: string, invoiceId: string): Promise<InvoiceDetailView | null> {
    const invoice = await this.invoices.findByPayer('organization', orgId, invoiceId);
    if (!invoice) return null;
    const lineItems = await this.invoices.listLineItems(invoice.id);
    return {
      ...toInvoiceView(invoice),
      lineItems: lineItems.map((li) => ({
        description: li.description,
        quantity: li.quantity,
        unitPriceMinor: li.unitPriceMinor,
        amountMinor: li.amountMinor,
      })),
    };
  }
}

function toInvoiceView(row: InvoiceRow): InvoiceView {
  return {
    id: row.id,
    number: row.number,
    payerType: row.payerType,
    payerId: row.payerId,
    currency: row.currency,
    subtotalMinor: row.subtotalMinor,
    taxMinor: row.taxMinor,
    totalMinor: row.totalMinor,
    status: row.status,
    issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
    paidAt: row.paidAt ? row.paidAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}
