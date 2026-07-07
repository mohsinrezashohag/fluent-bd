import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { seed } from '../database/seed';
import { ProductsService } from '../catalogue/products.service';
import { MockPaymentProvider } from '../providers/payment/mock-payment.provider';
import { OutboxService } from '../platform/outbox.service';
import { EarningsRepository } from './earnings.repository';
import { EntitlementsRepository } from './entitlements.repository';
import { InvoicesRepository } from './invoices.repository';
import { LedgerPostingService } from './ledger-posting.service';
import { LessonChargeService } from './lesson-charge.service';
import { PurchaseService } from './purchase.service';
import { PurchasesRepository } from './purchases.repository';
import { SeatBillingService } from './seat-billing.service';
import { TopupService } from './topup.service';
import { WalletsRepository } from './wallets.repository';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

const configStub = {
  get: (key: string, def?: unknown) =>
    key === 'payment.webhookSecret' ? 'test-webhook-secret' : def,
} as unknown as ConfigService;

describe('PurchaseService (PGlite — webhook → entitlement, round-trip with charge)', () => {
  let pg: PGlite;
  let payment: MockPaymentProvider;
  let purchase: PurchaseService;
  let topup: TopupService;
  let charge: LessonChargeService;
  let bundleProductId: string; // lesson pack of 10 units, 100000 BDT
  let passProductId: string; // seeded 30-day pass

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    await seed(db); // ledger accounts + catalogue + payg/pass products

    const ids = await pg.query<{ market_id: string; language_id: string }>(
      `select market_id, language_id from products where type='payg' limit 1`,
    );
    const inserted = await pg.query<{ id: string }>(
      `insert into products (type, market_id, language_id, price_minor, currency, metadata, is_active)
       values ('bundle', $1, $2, 100000, 'BDT', '{"units":10}'::jsonb, true) returning id`,
      [ids.rows[0]!.market_id, ids.rows[0]!.language_id],
    );
    bundleProductId = inserted.rows[0]!.id;
    passProductId = (
      await pg.query<{ id: string }>(`select id from products where type='pass' limit 1`)
    ).rows[0]!.id;

    payment = new MockPaymentProvider(configStub);
    const products = new ProductsService(db);
    const posting = new LedgerPostingService(db);
    const wallets = new WalletsRepository(db);
    const entitlements = new EntitlementsRepository(db);
    purchase = new PurchaseService(
      db,
      payment,
      products,
      posting,
      entitlements,
      new PurchasesRepository(db),
    );
    const seatBilling = new SeatBillingService(
      db,
      payment,
      posting,
      new InvoicesRepository(db),
      entitlements,
      new OutboxService(db),
    );
    topup = new TopupService(db, payment, products, posting, wallets, purchase, seatBilling);
    charge = new LessonChargeService(posting, wallets, entitlements, new EarningsRepository(db));
  });

  afterAll(async () => {
    await pg.close();
  });

  // Drive a purchase through initiate → signed webhook (routed by TopupService to PurchaseService).
  async function buy(userId: string, productId: string): Promise<string> {
    const init = await purchase.initiate(userId, productId, `idem-${randomUUID()}`);
    const txnId = init.paymentTransactionId;
    const amount = Number(
      (
        await pg.query<{ amount_minor: string }>(
          `select amount_minor from payment_transactions where id=$1`,
          [txnId],
        )
      ).rows[0]!.amount_minor,
    );
    const signed = payment.simulate({ reference: txnId, amountMinor: amount, currency: 'BDT' });
    await topup.handleWebhook('mock', signed.rawBody, signed.signature);
    return txnId;
  }

  async function entitlementsOf(
    userId: string,
  ): Promise<Array<{ id: string; kind: string; remaining_units: number | null; status: string }>> {
    return (
      await pg.query<{ id: string; kind: string; remaining_units: number | null; status: string }>(
        `select id, kind, remaining_units, status from entitlements where owner_user_id=$1`,
        [userId],
      )
    ).rows;
  }
  async function accountNet(code: string): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries le join ledger_accounts la on la.id = le.account_id where la.code=$1`,
      [code],
    );
    return Number(r.rows[0]!.s);
  }
  async function totalLedger(): Promise<number> {
    const r = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s from ledger_entries`,
    );
    return Number(r.rows[0]!.s);
  }

  it('issues exactly one lesson-pack entitlement and a paid receipt; ledger nets to zero', async () => {
    const userId = randomUUID();
    const txnId = await buy(userId, bundleProductId);

    const ents = await entitlementsOf(userId);
    expect(ents).toHaveLength(1);
    expect(ents[0]!.kind).toBe('lesson_pack');
    expect(ents[0]!.remaining_units).toBe(10);
    expect(ents[0]!.status).toBe('active');

    // platform_revenue holds the prepaid gross (ENTITLEMENT_ACCOUNTING); the whole group nets to zero.
    expect(await accountNet('platform_revenue')).toBe(100_000);
    expect(await accountNet('gateway_clearing')).toBe(-100_000);
    expect(await totalLedger()).toBe(0);

    // A paid receipt invoice was issued for the purchase.
    const receipt = await pg.query<{ status: string; total_minor: string }>(
      `select status, total_minor from invoices where number=$1`,
      [`RCPT-${txnId}`],
    );
    expect(receipt.rows[0]?.status).toBe('paid');
    expect(Number(receipt.rows[0]!.total_minor)).toBe(100_000);
  });

  it('does not double-issue on a replayed webhook (idempotent)', async () => {
    const userId = randomUUID();
    const init = await purchase.initiate(userId, bundleProductId, `idem-${randomUUID()}`);
    const txnId = init.paymentTransactionId;
    const signed = payment.simulate({ reference: txnId, amountMinor: 100_000, currency: 'BDT' });

    await topup.handleWebhook('mock', signed.rawBody, signed.signature);
    await topup.handleWebhook('mock', signed.rawBody, signed.signature); // replay

    expect(await entitlementsOf(userId)).toHaveLength(1); // issued exactly once
    const purchaseRows = await pg.query<{ n: string }>(
      `select count(*) as n from purchases where payment_transaction_id=$1`,
      [txnId],
    );
    expect(Number(purchaseRows.rows[0]!.n)).toBe(1);
  });

  it('issues a pass entitlement with an expiry (no units)', async () => {
    const userId = randomUUID();
    await buy(userId, passProductId);

    const ents = await entitlementsOf(userId);
    expect(ents).toHaveLength(1);
    expect(ents[0]!.kind).toBe('pass');
    expect(ents[0]!.remaining_units).toBeNull();
    const row = await pg.query<{ expires_at: string | null }>(
      `select expires_at from entitlements where id=$1`,
      [ents[0]!.id],
    );
    expect(row.rows[0]!.expires_at).not.toBeNull();
  });

  it('round-trip: a lesson charge consumes the purchased pack and books the tutor earning', async () => {
    const learner = randomUUID();
    const tutor = randomUUID();
    await buy(learner, bundleProductId);
    const platformBefore = await accountNet('platform_revenue');

    const sessionId = randomUUID();
    const result = await charge.chargeSession({
      sessionId,
      learnerUserId: learner,
      tutorUserId: tutor,
      currency: 'BDT',
      grossMinor: 10_000,
      feeMinor: 2_000,
      minutes: 30,
    });

    expect(result.fundedByEntitlement).toBe(true); // consumed the pack, not the wallet

    // Pack decremented 10 → 9.
    const ents = await entitlementsOf(learner);
    expect(ents[0]!.remaining_units).toBe(9);

    // Net reclassified from platform_revenue into tutor_payable; the round-trip reconciles to zero.
    expect(await accountNet('platform_revenue')).toBe(platformBefore - 8_000);
    expect(await accountNet('tutor_payable')).toBe(8_000);
    expect(await totalLedger()).toBe(0);

    // The tutor earning subledger booked the net.
    const earning = await pg.query<{ net_minor: string; status: string }>(
      `select net_minor, status from tutor_earnings where session_id=$1`,
      [sessionId],
    );
    expect(Number(earning.rows[0]!.net_minor)).toBe(8_000);
    expect(earning.rows[0]!.status).toBe('accrued');
  });
});
