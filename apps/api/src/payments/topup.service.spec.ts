import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { ProductsService } from '../catalogue/products.service';
import { MockPaymentProvider } from '../providers/payment/mock-payment.provider';
import { seed } from '../database/seed';
import { OutboxService } from '../platform/outbox.service';
import { EntitlementsRepository } from './entitlements.repository';
import { InvoicesRepository } from './invoices.repository';
import { LedgerPostingService } from './ledger-posting.service';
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

describe('TopupService (PGlite — webhook → ledger → receipt)', () => {
  let pg: PGlite;
  let db: DrizzleDB;
  let topup: TopupService;
  let payment: MockPaymentProvider;
  let paygProductId: string;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    await seed(db); // ledger accounts + catalogue + the payg product

    const product = await pg.query<{ id: string }>(
      `select id from products where type = 'payg' limit 1`,
    );
    paygProductId = product.rows[0]!.id;

    payment = new MockPaymentProvider(configStub);
    const products = new ProductsService(db);
    const posting = new LedgerPostingService(db);
    const purchase = new PurchaseService(
      db,
      payment,
      products,
      posting,
      new EntitlementsRepository(db),
      new PurchasesRepository(db),
    );
    const seatBilling = new SeatBillingService(
      db,
      payment,
      posting,
      new InvoicesRepository(db),
      new EntitlementsRepository(db),
      new OutboxService(db),
    );
    topup = new TopupService(
      db,
      payment,
      products,
      posting,
      new WalletsRepository(db),
      purchase,
      seatBilling,
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  async function balance(userId: string): Promise<number> {
    const res = await pg.query<{ b: string }>(
      `select coalesce((select balance_cached_minor from wallets where owner_user_id = $1 and currency='BDT'), 0) as b`,
      [userId],
    );
    return Number(res.rows[0]!.b);
  }

  async function initiate(userId: string): Promise<{ txnId: string; amount: number }> {
    const result = await topup.initiate(userId, paygProductId, `idem-${randomUUID()}`);
    const txn = await pg.query<{ amount_minor: string }>(
      `select amount_minor from payment_transactions where id = $1`,
      [result.paymentTransactionId],
    );
    return { txnId: result.paymentTransactionId, amount: Number(txn.rows[0]!.amount_minor) };
  }

  it('credits the wallet and issues a paid receipt on a verified webhook', async () => {
    const userId = randomUUID();
    const { txnId, amount } = await initiate(userId);

    const signed = payment.simulate({ reference: txnId, amountMinor: amount, currency: 'BDT' });
    await topup.handleWebhook('mock', signed.rawBody, signed.signature);

    expect(await balance(userId)).toBe(amount);

    // Wallet balance equals the summed ledger entries.
    const sum = await pg.query<{ s: string }>(
      `select coalesce(sum(case direction when 'credit' then amount_minor else -amount_minor end),0) as s
       from ledger_entries le join wallets w on w.id = le.wallet_id where w.owner_user_id = $1`,
      [userId],
    );
    expect(Number(sum.rows[0]!.s)).toBe(amount);

    // A paid receipt invoice exists for the transaction.
    const receipt = await pg.query<{ status: string; total_minor: string }>(
      `select status, total_minor from invoices where number = $1`,
      [`RCPT-${txnId}`],
    );
    expect(receipt.rows[0]?.status).toBe('paid');
    expect(Number(receipt.rows[0]!.total_minor)).toBe(amount);

    // The transaction is marked paid and verified.
    const txn = await pg.query<{ status: string; webhook_verified_at: string | null }>(
      `select status, webhook_verified_at from payment_transactions where id = $1`,
      [txnId],
    );
    expect(txn.rows[0]?.status).toBe('paid');
    expect(txn.rows[0]?.webhook_verified_at).not.toBeNull();
  });

  it('does not double-credit on a replayed webhook (idempotent)', async () => {
    const userId = randomUUID();
    const { txnId, amount } = await initiate(userId);
    const signed = payment.simulate({ reference: txnId, amountMinor: amount, currency: 'BDT' });

    await topup.handleWebhook('mock', signed.rawBody, signed.signature);
    await topup.handleWebhook('mock', signed.rawBody, signed.signature); // replay

    expect(await balance(userId)).toBe(amount); // credited exactly once
    const count = await pg.query<{ n: string }>(
      `select count(*) as n from ledger_entries where ref_id = $1`,
      [txnId],
    );
    expect(Number(count.rows[0]!.n)).toBe(2); // one balanced pair, not four
  });

  it('rejects a tampered webhook body (signature mismatch) and credits nothing', async () => {
    const userId = randomUUID();
    const { txnId, amount } = await initiate(userId);
    const signed = payment.simulate({ reference: txnId, amountMinor: amount, currency: 'BDT' });
    const tampered = signed.rawBody.replace(String(amount), String(amount * 10));

    await expect(topup.handleWebhook('mock', tampered, signed.signature)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(await balance(userId)).toBe(0);
  });

  it('rejects a stale (replay-window) webhook timestamp', async () => {
    const userId = randomUUID();
    const { txnId, amount } = await initiate(userId);
    // Sign with a timestamp well outside the tolerance window.
    const stale = payment.simulate(
      { reference: txnId, amountMinor: amount, currency: 'BDT' },
      Date.now() - 400_000,
    );

    await expect(topup.handleWebhook('mock', stale.rawBody, stale.signature)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(await balance(userId)).toBe(0);
  });
});
