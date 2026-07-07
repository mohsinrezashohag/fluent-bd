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

describe('Sessions (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerId: string;
  let learnerToken: string;
  let tutorToken: string;
  let strangerToken: string;
  let tutorId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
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

    // A verified tutor; a learner holding a lesson pack so the charge is entitlement-funded.
    tutorId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000070') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [
      tutorId,
    ]);
    learnerId = randomUUID();
    await pg.query(
      `insert into entitlements (owner_user_id, kind, remaining_units, status) values ($1,'lesson_pack',5,'active')`,
      [learnerId],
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

    const tokens = moduleRef.get(TokenService, { strict: false });
    learnerToken = await tokens.signAccess(learnerId, ['learner']);
    tutorToken = await tokens.signAccess(tutorId, ['tutor']);
    strangerToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  async function entitlementUnits(): Promise<number> {
    const r = await pg.query<{ u: number }>(
      `select remaining_units as u from entitlements where owner_user_id=$1`,
      [learnerId],
    );
    return r.rows[0]!.u;
  }

  it('runs the full lesson: start → join → end(charge) → refund, with RBAC', async () => {
    // 1. Learner starts a session with a verified tutor.
    const started = await request(app.getHttpServer())
      .post('/api/v1/sessions')
      .set(...bearer(learnerToken))
      .send({ tutorId, mode: 'video' })
      .expect(201);
    expect(started.body.data.session.status).toBe('active');
    expect(started.body.data.join.token).toContain(learnerId);
    const sessionId: string = started.body.data.session.id;

    // 2. The tutor joins (gets a host token).
    const joined = await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/join`)
      .set(...bearer(tutorToken))
      .expect(200);
    expect(joined.body.data.token).toContain(tutorId);

    // A non-participant cannot end the session.
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/end`)
      .set(...bearer(strangerToken))
      .send({ outcome: 'completed' })
      .expect(403);

    // 3. Simulate ~30 minutes elapsed, then the learner ends it → entitlement-funded charge.
    await pg.query(`update sessions set started_at=$1 where id=$2`, [
      new Date(Date.now() - 30 * 60_000),
      sessionId,
    ]);
    const ended = await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/end`)
      .set(...bearer(learnerToken))
      .send({ outcome: 'completed' })
      .expect(200);
    expect(ended.body.data.session.status).toBe('completed');
    expect(ended.body.data.charge.fundedByEntitlement).toBe(true);
    expect(await entitlementUnits()).toBe(4); // consumed one

    // 4. The session view + recording reference are readable by the learner.
    const view = await request(app.getHttpServer())
      .get(`/api/v1/sessions/${sessionId}`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(view.body.data.recordingUrl).toContain('mem://recordings/');

    // 5. A stranger cannot refund; the learner can → entitlement restored.
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/refund`)
      .set(...bearer(strangerToken))
      .expect(403);

    const refunded = await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/refund`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(refunded.body.data.refund.alreadyRefunded).toBe(false);
    expect(await entitlementUnits()).toBe(5); // unit restored on refund
  });

  it('requires auth', async () => {
    await request(app.getHttpServer()).get('/api/v1/sessions').expect(401);
  });
});
