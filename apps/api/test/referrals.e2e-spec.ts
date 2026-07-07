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
import { REFERRAL_REWARD_MINOR } from '../src/engagement/referrals.constants';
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

describe('Referrals (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let relay: OutboxRelay;
  let referrerId: string;
  let referrerToken: string;
  let refereeId: string;
  let refereeToken: string;
  let strangerToken: string;
  let tutorId: string;
  let referralCode: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  async function referrerBalance(): Promise<number> {
    const res = await request(app.getHttpServer())
      .get('/api/v1/wallet')
      .set(...bearer(referrerToken))
      .expect(200);
    const wallets: { balanceMinor: number }[] = res.body.data.wallets;
    return wallets.reduce((sum, w) => sum + w.balanceMinor, 0);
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
      `insert into ledger_accounts (code, kind) values ('user_wallet','liability'),('platform_revenue','revenue'),('tutor_payable','liability'),('gateway_clearing','asset'),('promo','expense')`,
    );
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

    tutorId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000077') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [
      tutorId,
    ]);

    referrerId = randomUUID();
    refereeId = randomUUID();
    // The referee needs a way to pay for the qualifying lesson — give them a lesson pack.
    await pg.query(
      `insert into entitlements (owner_user_id, kind, remaining_units, status) values ($1,'lesson_pack',5,'active')`,
      [refereeId],
    );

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

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    relay = moduleRef.get(OutboxRelay, { strict: false });
    const tokens = moduleRef.get(TokenService, { strict: false });
    referrerToken = await tokens.signAccess(referrerId, ['learner']);
    refereeToken = await tokens.signAccess(refereeId, ['learner']);
    strangerToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth', async () => {
    await request(app.getHttpServer()).get('/api/v1/me/referral').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/referrals/redeem')
      .send({ code: 'ABCD1234' })
      .expect(401);
  });

  it('issues one stable code per user', async () => {
    const first = await request(app.getHttpServer())
      .get('/api/v1/me/referral')
      .set(...bearer(referrerToken))
      .expect(200);
    expect(first.body.data.rewardStatus).toBe('pending');
    expect(first.body.data.refereeUserId).toBeNull();
    referralCode = first.body.data.code;
    expect(typeof referralCode).toBe('string');

    const second = await request(app.getHttpServer())
      .get('/api/v1/me/referral')
      .set(...bearer(referrerToken))
      .expect(200);
    expect(second.body.data.code).toBe(referralCode); // same code, idempotent
  });

  it('rejects self-referral (400) and an unknown code (404)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/referrals/redeem')
      .set(...bearer(referrerToken))
      .send({ code: referralCode })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/referrals/redeem')
      .set(...bearer(refereeToken))
      .send({ code: 'ZZZZ9999' })
      .expect(404);
  });

  it('redeems the code (links the referee) and blocks a second redemption (409)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/referrals/redeem')
      .set(...bearer(refereeToken))
      .send({ code: referralCode })
      .expect(201);
    expect(res.body.data.rewardStatus).toBe('redeemed');
    expect(res.body.data.refereeUserId).toBe(refereeId);

    // The code is spent — a stranger cannot redeem it again.
    await request(app.getHttpServer())
      .post('/api/v1/referrals/redeem')
      .set(...bearer(strangerToken))
      .send({ code: referralCode })
      .expect(409);
  });

  it('grants the referrer bonus once the referee completes a lesson (via the relay), exactly once', async () => {
    expect(await referrerBalance()).toBe(0); // no reward yet

    const started = await request(app.getHttpServer())
      .post('/api/v1/sessions')
      .set(...bearer(refereeToken))
      .send({ tutorId, mode: 'video' })
      .expect(201);
    const sessionId: string = started.body.data.session.id;
    await pg.query(`update sessions set started_at=$1 where id=$2`, [
      new Date(Date.now() - 30 * 60_000),
      sessionId,
    ]);
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/end`)
      .set(...bearer(refereeToken))
      .send({ outcome: 'completed' })
      .expect(200);

    // Before the relay drains the session.completed event, no bonus.
    expect(await referrerBalance()).toBe(0);

    await relay.runOnce();
    expect(await referrerBalance()).toBe(REFERRAL_REWARD_MINOR);

    // The referral is now granted.
    const granted = await request(app.getHttpServer())
      .get('/api/v1/me/referral')
      .set(...bearer(referrerToken))
      .expect(200);
    expect(granted.body.data.rewardStatus).toBe('granted');

    // Re-draining (at-least-once) does not double-credit.
    await pg.query(`update outbox_events set published_at=null where aggregate_id=$1`, [sessionId]);
    await relay.runOnce();
    expect(await referrerBalance()).toBe(REFERRAL_REWARD_MINOR);
  });
});
