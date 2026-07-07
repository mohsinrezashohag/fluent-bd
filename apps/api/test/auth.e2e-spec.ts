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
import * as schema from '../src/database/schema';
import { SMS_PROVIDER } from '../src/providers/provider.tokens';
import { ConsoleSmsProvider } from '../src/providers/sms/console-sms.provider';

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

// Fake pool for DatabaseService/health; the real data access uses the PGlite-backed DRIZZLE.
const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let sms: ConsoleSmsProvider;
  let sendOtpSpy: jest.SpyInstance;

  const phone = '+8801712345678';

  function lastOtpCode(): string {
    return (sendOtpSpy.mock.calls.at(-1)?.[0] as { code: string }).code;
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' });

    sms = new ConsoleSmsProvider();
    sendOtpSpy = jest.spyOn(sms, 'sendOtp');

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .overrideProvider(SMS_PROVIDER)
      .useValue(sms)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('rejects an invalid phone with the standard error envelope (400)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: 'not-a-phone' })
      .expect(400);
    expect(res.body.error.code).toBe('validation_failed');
  });

  it('runs the full OTP → tokens → /me → refresh → logout flow', async () => {
    // 1. request OTP (the dev SMS adapter "sends" it; we read the code from the spy).
    const requested = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone })
      .expect(200);
    expect(requested.body.data.phone).toBe(phone);
    const code = lastOtpCode();

    // 2. verify → tokens + user.
    const verified = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    const { access, refresh, user } = verified.body.data;
    expect(user.phone).toBe(phone);
    expect(user.roles).toContain('learner');

    // 3. GET /me with the access token.
    const me = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${access}`)
      .expect(200);
    expect(me.body.data.id).toBe(user.id);

    // 3b. GET /me without a token → 401 standard envelope.
    const unauth = await request(app.getHttpServer()).get('/api/v1/me').expect(401);
    expect(unauth.body.error.code).toBe('unauthorized');

    // 4. refresh rotates the tokens.
    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refresh })
      .expect(200);
    expect(refreshed.body.data.access).toBeDefined();
    expect(refreshed.body.data.refresh).not.toBe(refresh);
    // The old refresh is now single-use-consumed.
    await request(app.getHttpServer()).post('/api/v1/auth/refresh').send({ refresh }).expect(401);

    // 5. logout revokes the (rotated) refresh token.
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${access}`)
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refresh: refreshed.body.data.refresh })
      .expect(401);
  });

  it('rejects a wrong OTP code (401)', async () => {
    const other = '+8801799999999';
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: other })
      .expect(200);
    const code = lastOtpCode();
    const wrong = code === '000000' ? '111111' : '000000';
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: other, code: wrong })
      .expect(401);
    expect(res.body.error.code).toBe('otp_invalid');
  });
});
