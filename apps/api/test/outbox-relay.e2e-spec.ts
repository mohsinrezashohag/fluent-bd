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

describe('Outbox relay (e2e — end-to-end async plane)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let relay: OutboxRelay;
  let learnerId: string;
  let learnerToken: string;
  let tutorId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    process.env.ASYNC_RELAY_POLL_MS = '0'; // belt-and-suspenders: no auto-loop in the e2e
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
        `insert into users (phone) values ('+8801710000080') returning id`,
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
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  async function notificationCount(): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from notifications where user_id=$1`,
      [learnerId],
    );
    return Number(r.rows[0]!.n);
  }
  async function unpublishedSessionEvents(sessionId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from outbox_events where aggregate_id=$1 and event_type='session.completed' and published_at is null`,
      [sessionId],
    );
    return Number(r.rows[0]!.n);
  }

  it('completes a session over HTTP, then the relay dispatches the event to the notification handler (idempotently)', async () => {
    // Drive a real lesson to completion (entitlement-funded charge) → session.completed is emitted.
    const started = await request(app.getHttpServer())
      .post('/api/v1/sessions')
      .set(...bearer(learnerToken))
      .send({ tutorId, mode: 'video' })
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

    // The event is in the outbox, unpublished, and nothing has consumed it yet.
    expect(await unpublishedSessionEvents(sessionId)).toBe(1);
    expect(await notificationCount()).toBe(0);

    // Drain the outbox → the registered engagement handler creates the notification, event published.
    await relay.runOnce();
    expect(await unpublishedSessionEvents(sessionId)).toBe(0);
    expect(await notificationCount()).toBe(1);

    // At-least-once redelivery (simulate a lost publish-mark) stays idempotent.
    await pg.query(`update outbox_events set published_at=null where aggregate_id=$1`, [sessionId]);
    await relay.runOnce();
    expect(await notificationCount()).toBe(1);
  });
});
