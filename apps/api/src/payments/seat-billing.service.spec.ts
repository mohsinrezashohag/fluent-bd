import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { paymentTransactions } from '../database/schema';
import { OutboxService } from '../platform/outbox.service';
import { MockPaymentProvider } from '../providers/payment/mock-payment.provider';
import { EntitlementsRepository } from './entitlements.repository';
import { InvoicesRepository } from './invoices.repository';
import { LedgerPostingService } from './ledger-posting.service';
import { SeatBillingService } from './seat-billing.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');
const configStub = {
  get: (key: string, def?: unknown) =>
    key === 'payment.webhookSecret' ? 'test-webhook-secret' : def,
} as unknown as ConfigService;

describe('SeatBillingService (PGlite)', () => {
  let pg: PGlite;
  let db: DrizzleDB;
  let seatBilling: SeatBillingService;

  const SEATS = 5;
  const UNIT = 50_000;
  const TOTAL = SEATS * UNIT; // 250_000

  async function txnById(id: string): Promise<typeof paymentTransactions.$inferSelect> {
    const [row] = await db.select().from(paymentTransactions).where(eq(paymentTransactions.id, id));
    return row!;
  }
  async function signedSumForSub(subId: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries where ref_type='org_subscription' and ref_id=$1`,
      [subId],
    );
    return Number(r.rows[0]!.s);
  }
  async function groupsForSub(subId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(distinct txn_group_id) as n from ledger_entries where ref_type='org_subscription' and ref_id=$1`,
      [subId],
    );
    return Number(r.rows[0]!.n);
  }
  async function accountBalance(code: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries le join ledger_accounts a on a.id = le.account_id where a.code=$1`,
      [code],
    );
    return Number(r.rows[0]!.s);
  }
  async function invoiceStatus(invoiceId: string): Promise<string> {
    const r = await pg.query<{ status: string }>(`select status from invoices where id=$1`, [
      invoiceId,
    ]);
    return r.rows[0]!.status;
  }
  async function paidEventCount(subId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from outbox_events where aggregate_id=$1 and event_type='org_subscription.paid'`,
      [subId],
    );
    return Number(r.rows[0]!.n);
  }

  async function open(): Promise<{
    orgId: string;
    subId: string;
    invoiceId: string;
    txnId: string;
  }> {
    const orgId = randomUUID();
    const subId = randomUUID();
    const res = await seatBilling.openSeatSubscriptionInvoice({
      orgId,
      orgSubscriptionId: subId,
      seats: SEATS,
      unitPriceMinor: UNIT,
      currency: 'BDT',
      planLabel: 'Team',
    });
    return { orgId, subId, invoiceId: res.invoiceId, txnId: res.paymentTransactionId };
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('gateway_clearing','asset'),('platform_revenue','revenue')`,
    );
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    seatBilling = new SeatBillingService(
      db,
      new MockPaymentProvider(configStub),
      new LedgerPostingService(db),
      new InvoicesRepository(db),
      new EntitlementsRepository(db),
      new OutboxService(db),
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  it('opens an organization invoice + line item + payment transaction (no wallet)', async () => {
    const { orgId, subId, invoiceId, txnId } = await open();

    const inv = await pg.query<{
      payer_type: string;
      payer_id: string;
      subtotal_minor: string;
      tax_minor: string;
      total_minor: string;
      status: string;
    }>(
      `select payer_type, payer_id, subtotal_minor, tax_minor, total_minor, status from invoices where id=$1`,
      [invoiceId],
    );
    expect(inv.rows[0]!.payer_type).toBe('organization');
    expect(inv.rows[0]!.payer_id).toBe(orgId);
    expect(Number(inv.rows[0]!.subtotal_minor)).toBe(TOTAL);
    expect(Number(inv.rows[0]!.tax_minor)).toBe(0);
    expect(Number(inv.rows[0]!.total_minor)).toBe(TOTAL);
    expect(inv.rows[0]!.status).toBe('issued');

    const li = await pg.query<{ quantity: number; amount_minor: string }>(
      `select quantity, amount_minor from invoice_line_items where invoice_id=$1`,
      [invoiceId],
    );
    expect(li.rows[0]!.quantity).toBe(SEATS);
    expect(Number(li.rows[0]!.amount_minor)).toBe(TOTAL);

    const txn = await txnById(txnId);
    expect(txn.payerType).toBe('organization');
    expect(txn.amountMinor).toBe(TOTAL);
    expect((txn.metadata as { kind?: string; orgSubscriptionId?: string }).kind).toBe(
      'seat_subscription',
    );
    expect((txn.metadata as { orgSubscriptionId?: string }).orgSubscriptionId).toBe(subId);
  });

  it('fulfils a paid subscription: balanced revenue post, invoice paid, activation event — idempotent', async () => {
    const { subId, invoiceId, txnId } = await open();

    await seatBilling.fulfillSeatSubscription(await txnById(txnId));

    expect(await signedSumForSub(subId)).toBe(0); // balanced group
    expect(await invoiceStatus(invoiceId)).toBe('paid');
    expect(await paidEventCount(subId)).toBe(1);
    expect(await groupsForSub(subId)).toBe(1);

    const gatewayBefore = await accountBalance('gateway_clearing');
    const revenueBefore = await accountBalance('platform_revenue');

    // Replay the webhook → no double post, no second event, invoice still paid once.
    await seatBilling.fulfillSeatSubscription(await txnById(txnId));
    expect(await groupsForSub(subId)).toBe(1);
    expect(await paidEventCount(subId)).toBe(1);
    expect(await invoiceStatus(invoiceId)).toBe('paid');
    expect(await accountBalance('gateway_clearing')).toBe(gatewayBefore);
    expect(await accountBalance('platform_revenue')).toBe(revenueBefore);
  });

  it('lists + reads invoices scoped to the paying org', async () => {
    const { orgId, invoiceId } = await open();
    const other = randomUUID();

    const list = await seatBilling.listOrgInvoices(orgId, 20, null);
    expect(list.invoices.map((i) => i.id)).toContain(invoiceId);

    const detail = await seatBilling.getOrgInvoice(orgId, invoiceId);
    expect(detail?.lineItems).toHaveLength(1);

    // A different org cannot read it.
    expect(await seatBilling.getOrgInvoice(other, invoiceId)).toBeNull();
  });
});
