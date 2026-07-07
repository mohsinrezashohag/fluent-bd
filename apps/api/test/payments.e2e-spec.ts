import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE, PG_POOL } from '../src/database/database.tokens';
import type { DrizzleDB } from '../src/database/drizzle.types';
import * as schema from '../src/database/schema';
import { seed } from '../src/database/seed';
import { TokenService } from '../src/identity/token.service';

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

describe('Payments / wallet top-up (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let access: string;
  let learnerId: string;
  let paygProductId: string;
  let bundleProductId: string;

  const auth = (): [string, string] => ['Authorization', `Bearer ${access}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    await seed(db);
    const product = await pg.query<{ id: string; market_id: string; language_id: string }>(
      `select id, market_id, language_id from products where type='payg' limit 1`,
    );
    paygProductId = product.rows[0]!.id;
    bundleProductId = (
      await pg.query<{ id: string }>(
        `insert into products (type, market_id, language_id, price_minor, currency, metadata, is_active)
         values ('bundle', $1, $2, 100000, 'BDT', '{"units":5}'::jsonb, true) returning id`,
        [product.rows[0]!.market_id, product.rows[0]!.language_id],
      )
    ).rows[0]!.id;

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const tokens = moduleRef.get(TokenService, { strict: false });
    learnerId = randomUUID();
    access = await tokens.signAccess(learnerId, ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires authentication for the wallet', async () => {
    await request(app.getHttpServer()).get('/api/v1/wallet').expect(401);
  });

  it('rejects a top-up without an Idempotency-Key (400)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/payments/topup')
      .set(...auth())
      .send({ productId: paygProductId })
      .expect(400);
    expect(res.body.error.code).toBe('idempotency_key_required');
  });

  it('tops up the wallet end-to-end: topup → signed webhook → balance + ledger', async () => {
    // 1. initiate → mock redirect + transaction id.
    const initiated = await request(app.getHttpServer())
      .post('/api/v1/payments/topup')
      .set(...auth())
      .set('Idempotency-Key', randomUUID())
      .send({ productId: paygProductId })
      .expect(200);
    const txnId: string = initiated.body.data.paymentTransactionId;
    expect(initiated.body.data.redirectUrl).toContain('/dev/payments/simulate');

    const txn = await pg.query<{ amount_minor: string }>(
      `select amount_minor from payment_transactions where id=$1`,
      [txnId],
    );
    const amount = Number(txn.rows[0]!.amount_minor);

    // 2. dev "simulate paid" produces the signed webhook.
    const simulated = await request(app.getHttpServer())
      .post('/api/v1/dev/payments/simulate')
      .send({ reference: txnId, amountMinor: amount, currency: 'BDT' })
      .expect(201);
    const { signature, rawBody } = simulated.body.data;

    // 3. deliver the signed webhook to the real handler → credits the wallet.
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('x-fluentbd-signature', signature)
      .set('Content-Type', 'application/json')
      .send(rawBody)
      .expect(200);

    // 4. balance reflects the credit.
    const wallet = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set(...auth())
      .expect(200);
    expect(wallet.body.data.wallets[0].balanceMinor).toBe(amount);

    // 5. ledger lists the credit entry (cursor-paginated envelope).
    const ledger = await request(app.getHttpServer())
      .get('/api/v1/wallet/ledger')
      .set(...auth())
      .expect(200);
    expect(Array.isArray(ledger.body.data)).toBe(true);
    expect(ledger.body.data.some((e: { direction: string }) => e.direction === 'credit')).toBe(
      true,
    );
    expect(ledger.body.meta.pagination).toBeDefined();

    // 6. a replayed webhook does not double-credit.
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('x-fluentbd-signature', signature)
      .set('Content-Type', 'application/json')
      .send(rawBody)
      .expect(200);
    const after = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set(...auth())
      .expect(200);
    expect(after.body.data.wallets[0].balanceMinor).toBe(amount);
  });

  it('buys a pack end-to-end: purchase → signed webhook → entitlement issued', async () => {
    const initiated = await request(app.getHttpServer())
      .post('/api/v1/purchases')
      .set(...auth())
      .set('Idempotency-Key', randomUUID())
      .send({ productId: bundleProductId })
      .expect(200);
    const txnId: string = initiated.body.data.paymentTransactionId;

    const simulated = await request(app.getHttpServer())
      .post('/api/v1/dev/payments/simulate')
      .send({ reference: txnId, amountMinor: 100_000, currency: 'BDT' })
      .expect(201);
    const { signature, rawBody } = simulated.body.data;

    await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('x-fluentbd-signature', signature)
      .set('Content-Type', 'application/json')
      .send(rawBody)
      .expect(200);

    const ents = await pg.query<{ kind: string; remaining_units: number | null }>(
      `select kind, remaining_units from entitlements where owner_user_id=$1`,
      [learnerId],
    );
    expect(ents.rows).toHaveLength(1);
    expect(ents.rows[0]!.kind).toBe('lesson_pack');
    expect(ents.rows[0]!.remaining_units).toBe(5);
  });

  it('rejects a tampered webhook (401)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('x-fluentbd-signature', 't=1,v1=deadbeef')
      .set('Content-Type', 'application/json')
      .send('{"id":"x","type":"payment.paid","reference":"x","amountMinor":1,"currency":"BDT"}')
      .expect(401);
  });
});
