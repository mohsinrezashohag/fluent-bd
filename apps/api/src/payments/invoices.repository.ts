import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { encodeCursor, decodeCursor } from '../common/cursor';
import { DRIZZLE } from '../database/database.tokens';
import type { DrizzleDB, DrizzleTx } from '../database/drizzle.types';
import { invoiceLineItems, invoices } from '../database/schema';

export type InvoiceRow = typeof invoices.$inferSelect;
export type InvoiceLineItemRow = typeof invoiceLineItems.$inferSelect;

export interface LineItemInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}

export interface CreateInvoiceInput {
  payerType: string;
  payerId: string;
  number: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: string;
  issuedAt?: Date | null;
  lineItems: LineItemInput[];
}

export interface InvoicePage {
  rows: InvoiceRow[];
  nextCursor: string | null;
}

/** Data access for invoices + line items (payments context, §7). Invoices are polymorphic by payer
 *  (`user` | `organization`); the B2B seat flow issues `organization` invoices. */
@Injectable()
export class InvoicesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Create an invoice with its line items. The unique `number` makes (re)creation idempotent —
   *  a replay re-selects the existing invoice instead of duplicating it. */
  async createWithLineItemsWithinTx(
    tx: DrizzleTx,
    input: CreateInvoiceInput,
  ): Promise<{ invoice: InvoiceRow; created: boolean }> {
    const [created] = await tx
      .insert(invoices)
      .values({
        payerType: input.payerType,
        payerId: input.payerId,
        number: input.number,
        currency: input.currency,
        subtotalMinor: input.subtotalMinor,
        taxMinor: input.taxMinor,
        totalMinor: input.totalMinor,
        status: input.status,
        issuedAt: input.issuedAt ?? null,
      })
      .onConflictDoNothing({ target: invoices.number })
      .returning();

    if (!created) {
      const [existing] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.number, input.number))
        .limit(1);
      return { invoice: existing!, created: false };
    }

    if (input.lineItems.length > 0) {
      await tx.insert(invoiceLineItems).values(
        input.lineItems.map((li) => ({
          invoiceId: created.id,
          description: li.description,
          quantity: li.quantity,
          unitPriceMinor: li.unitPriceMinor,
          amountMinor: li.amountMinor,
        })),
      );
    }
    return { invoice: created, created: true };
  }

  /** Mark an issued invoice paid; returns the row only if THIS call flipped it (idempotent). */
  async markPaidWithinTx(tx: DrizzleTx, invoiceId: string): Promise<InvoiceRow | null> {
    const now = new Date();
    const [row] = await tx
      .update(invoices)
      .set({ status: 'paid', paidAt: now, updatedAt: now })
      .where(and(eq(invoices.id, invoiceId), ne(invoices.status, 'paid')))
      .returning();
    return row ?? null;
  }

  async findById(invoiceId: string): Promise<InvoiceRow | null> {
    const [row] = await this.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), isNull(invoices.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** A single invoice scoped to its payer (so one org can't read another's invoice). */
  async findByPayer(
    payerType: string,
    payerId: string,
    invoiceId: string,
  ): Promise<InvoiceRow | null> {
    const [row] = await this.db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, invoiceId),
          eq(invoices.payerType, payerType),
          eq(invoices.payerId, payerId),
          isNull(invoices.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listLineItems(invoiceId: string): Promise<InvoiceLineItemRow[]> {
    return this.db
      .select()
      .from(invoiceLineItems)
      .where(and(eq(invoiceLineItems.invoiceId, invoiceId), isNull(invoiceLineItems.deletedAt)));
  }

  /** A payer's invoices, newest first, keyset-paginated (CLAUDE.md §9). */
  async listByPayer(
    payerType: string,
    payerId: string,
    limit: number,
    cursor: string | null,
  ): Promise<InvoicePage> {
    const conditions: SQL[] = [
      eq(invoices.payerType, payerType),
      eq(invoices.payerId, payerId),
      isNull(invoices.deletedAt),
    ];
    const decoded = cursor ? decodeCursor(cursor, 2) : null;
    if (decoded) {
      const [createdAt, id] = decoded;
      const at = new Date(createdAt!);
      conditions.push(
        or(lt(invoices.createdAt, at), and(eq(invoices.createdAt, at), lt(invoices.id, id!)))!,
      );
    }

    const rows = await this.db
      .select()
      .from(invoices)
      .where(and(...conditions))
      .orderBy(desc(invoices.createdAt), desc(invoices.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null;
    return { rows: page, nextCursor };
  }
}
