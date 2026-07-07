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
import { TokenService } from '../src/identity/token.service';
import { OutboxRelay } from '../src/platform/outbox-relay';
import { MEDIA_PROVIDER, STORAGE_PROVIDER } from '../src/providers/provider.tokens';
import type { MediaProvider } from '../src/providers/media/media-provider.interface';
import type { StorageProvider } from '../src/providers/storage/storage-provider.interface';

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;
const fakeMedia: MediaProvider = {
  name: 'mock',
  createRoom: (i) => Promise.resolve({ roomId: `room_${randomUUID()}`, name: i.name }),
  issueJoinToken: (i) =>
    Promise.resolve({
      token: `tok_${i.identity}`,
      url: `mock://${i.roomId}`,
      expiresAt: '2099-01-01T00:00:00.000Z',
    }),
};
const fakeStorage: StorageProvider = {
  name: 'fake',
  put: (i) => Promise.resolve({ key: i.key, url: `mem://${i.key}`, size: 0 }),
  get: () => Promise.resolve(Buffer.from('')),
  getUrl: (k) => Promise.resolve(`mem://${k}`),
  delete: () => Promise.resolve(),
};

const SEATS = 5;
const TOTAL = SEATS * 50_000; // B2B_SEAT_UNIT_PRICE_MINOR

describe('B2B seat billing (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let relay: OutboxRelay;
  let adminId: string;
  let adminToken: string;
  let memberId: string;
  let memberToken: string;
  let outsiderToken: string;
  let tutorId: string;
  let orgId: string;
  let invoiceId: string;
  let paymentTransactionId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  async function pay(reference: string, amountMinor: number): Promise<void> {
    const sim = await request(app.getHttpServer())
      .post('/api/v1/dev/payments/simulate')
      .send({ reference, amountMinor, currency: 'BDT' })
      .expect(201);
    const { signature, rawBody } = sim.body.data;
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('x-fluentbd-signature', signature)
      .set('Content-Type', 'application/json')
      .send(rawBody)
      .expect(200);
  }
  async function subStatus(): Promise<string> {
    const r = await pg.query<{ status: string }>(
      `select status from org_subscriptions where org_id=$1`,
      [orgId],
    );
    return r.rows[0]!.status;
  }
  async function memberSeatCount(): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from entitlements where owner_user_id=$1 and kind='seat' and deleted_at is null`,
      [memberId],
    );
    return Number(r.rows[0]!.n);
  }
  async function endLesson(): Promise<void> {
    const started = await request(app.getHttpServer())
      .post('/api/v1/sessions')
      .set(...bearer(memberToken))
      .send({ tutorId, mode: 'video' })
      .expect(201);
    const sessionId: string = started.body.data.session.id;
    await pg.query(`update sessions set started_at=$1 where id=$2`, [
      new Date(Date.now() - 30 * 60_000),
      sessionId,
    ]);
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/end`)
      .set(...bearer(memberToken))
      .send({ outcome: 'completed' })
      .expect(200);
  }
  async function memberWalletBalance(): Promise<number> {
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set(...bearer(memberToken))
      .expect(200);
    return res.body.data.wallets.reduce(
      (sum: number, w: { balanceMinor: number }) => sum + w.balanceMinor,
      0,
    );
  }

  beforeAll(async () => {
    process.env.ASYNC_RELAY_POLL_MS = '0';
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('user_wallet','liability'),('platform_revenue','revenue'),('tutor_payable','liability'),('gateway_clearing','asset')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

    tutorId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000033') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [
      tutorId,
    ]);

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .overrideProvider(MEDIA_PROVIDER)
      .useValue(fakeMedia)
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(fakeStorage)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    relay = moduleRef.get(OutboxRelay, { strict: false });
    const tokens = moduleRef.get(TokenService, { strict: false });
    adminId = randomUUID();
    memberId = randomUUID();
    adminToken = await tokens.signAccess(adminId, ['learner']);
    memberToken = await tokens.signAccess(memberId, ['learner']);
    outsiderToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('an admin sets up an org + member and buys seats (invoice + redirect)', async () => {
    orgId = (
      await request(app.getHttpServer())
        .post('/api/v1/orgs')
        .set(...bearer(adminToken))
        .send({ name: 'Dhaka Corp' })
        .expect(201)
    ).body.data.org.id;
    await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(adminToken))
      .send({ userId: memberId })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/subscriptions`)
      .set(...bearer(adminToken))
      .send({ seats: SEATS, plan: 'Team', period: 'monthly' })
      .expect(201);
    expect(res.body.data.subscription.status).toBe('pending');
    expect(res.body.data.invoice.totalMinor).toBe(TOTAL);
    expect(res.body.data.redirectUrl).toBeTruthy();
    invoiceId = res.body.data.invoice.id;
    paymentTransactionId = res.body.data.paymentTransactionId;
  });

  it('forbids a non-admin from buying seats (403)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/subscriptions`)
      .set(...bearer(memberToken))
      .send({ seats: 1, plan: 'Team', period: 'monthly' })
      .expect(403);
  });

  it('paying the invoice (signed webhook) marks it paid and activates the subscription', async () => {
    await pay(paymentTransactionId, TOTAL);

    const invoices = await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/invoices`)
      .set(...bearer(adminToken))
      .expect(200);
    const inv = invoices.body.data.find((i: { id: string }) => i.id === invoiceId);
    expect(inv.status).toBe('paid');
    expect(invoices.body.meta.pagination).toBeDefined();

    expect(await subStatus()).toBe('pending'); // not active until the relay runs the handler
    await relay.runOnce();
    expect(await subStatus()).toBe('active');
  });

  it('a member’s lesson is funded by a lazily-claimed seat (wallet untouched), reused on the next', async () => {
    expect(await memberSeatCount()).toBe(0);
    expect(await memberWalletBalance()).toBe(0);

    await endLesson();
    expect(await memberSeatCount()).toBe(1); // seat claimed
    expect(await memberWalletBalance()).toBe(0); // funded by the seat, not the wallet

    await endLesson();
    expect(await memberSeatCount()).toBe(1); // reused, not re-claimed
    expect(await memberWalletBalance()).toBe(0);
  });

  it('re-delivering the webhook is idempotent (invoice still paid once)', async () => {
    await pay(paymentTransactionId, TOTAL);
    const invoices = await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/invoices`)
      .set(...bearer(adminToken))
      .expect(200);
    const paid = invoices.body.data.filter((i: { status: string }) => i.status === 'paid');
    expect(paid).toHaveLength(1);
  });

  it('reads a single invoice (admin) but hides invoices from non-admins / anon', async () => {
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/invoices/${invoiceId}`)
      .set(...bearer(adminToken))
      .expect(200);
    expect(detail.body.data.lineItems).toHaveLength(1);
    expect(detail.body.data.totalMinor).toBe(TOTAL);

    await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/invoices`)
      .set(...bearer(memberToken))
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/invoices`)
      .set(...bearer(outsiderToken))
      .expect(403);
    await request(app.getHttpServer()).get(`/api/v1/orgs/${orgId}/invoices`).expect(401);
  });
});
