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

describe('Learner progress (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let relay: OutboxRelay;
  let learnerId: string;
  let learnerToken: string;
  let otherToken: string;
  let tutorId: string;
  const trackId = randomUUID();

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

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
        `insert into users (phone) values ('+8801710000090') returning id`,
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

    relay = moduleRef.get(OutboxRelay, { strict: false });
    const tokens = moduleRef.get(TokenService, { strict: false });
    learnerToken = await tokens.signAccess(learnerId, ['learner']);
    otherToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth', async () => {
    await request(app.getHttpServer()).get('/api/v1/me/progress').expect(401);
  });

  it('completing a lesson advances the learner’s progress (via the relay)', async () => {
    const started = await request(app.getHttpServer())
      .post('/api/v1/sessions')
      .set(...bearer(learnerToken))
      .send({ tutorId, trackId, mode: 'video' })
      .expect(201);
    const sessionId: string = started.body.data.session.id;
    await pg.query(`update sessions set started_at=$1 where id=$2`, [
      new Date(Date.now() - 30 * 60_000),
      sessionId,
    ]);
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/end`)
      .set(...bearer(learnerToken))
      .send({ outcome: 'completed' })
      .expect(200);

    // Before the relay drains, progress is still empty.
    const before = await request(app.getHttpServer())
      .get('/api/v1/me/progress')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(before.body.data.totals.lessons).toBe(0);

    await relay.runOnce();

    const after = await request(app.getHttpServer())
      .get('/api/v1/me/progress')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(after.body.data.totals.lessons).toBe(1);
    expect(after.body.data.totals.minutes).toBeGreaterThan(0);
    expect(after.body.data.streak.current).toBe(1);
    expect(after.body.data.tracks.map((t: { trackId: string }) => t.trackId)).toContain(trackId);

    // Re-draining (at-least-once) does not double-count.
    await pg.query(`update outbox_events set published_at=null where aggregate_id=$1`, [sessionId]);
    await relay.runOnce();
    const again = await request(app.getHttpServer())
      .get('/api/v1/me/progress')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(again.body.data.totals.lessons).toBe(1);
  });

  it('is owner-scoped: another user sees their own (empty) progress', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/me/progress')
      .set(...bearer(otherToken))
      .expect(200);
    expect(res.body.data).toEqual({
      totals: { lessons: 0, minutes: 0 },
      streak: { current: 0, lastActiveOn: null },
      tracks: [],
    });
  });
});
