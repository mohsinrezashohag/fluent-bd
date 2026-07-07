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

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

describe('Notifications read surface (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerId: string;
  let learnerToken: string;
  let otherToken: string;
  let unreadId: string;
  let readId: string;
  let otherUserNotificationId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

    learnerId = randomUUID();
    const otherId = randomUUID();
    const insert = async (userId: string, status: string): Promise<string> =>
      (
        await pg.query<{ id: string }>(
          `insert into notifications (user_id, channel, template, status) values ($1,'inapp','session_completed',$2) returning id`,
          [userId, status],
        )
      ).rows[0]!.id;
    unreadId = await insert(learnerId, 'queued');
    readId = await insert(learnerId, 'read');
    otherUserNotificationId = await insert(otherId, 'queued');

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const tokens = moduleRef.get(TokenService, { strict: false });
    learnerToken = await tokens.signAccess(learnerId, ['learner']);
    otherToken = await tokens.signAccess(otherId, ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth', async () => {
    await request(app.getHttpServer()).get('/api/v1/me/notifications').expect(401);
  });

  it('lists only the caller’s notifications, cursor-paginated, with an unread filter', async () => {
    const all = await request(app.getHttpServer())
      .get('/api/v1/me/notifications')
      .set(...bearer(learnerToken))
      .expect(200);
    const ids = all.body.data.map((n: { id: string }) => n.id);
    expect(ids).toEqual(expect.arrayContaining([unreadId, readId]));
    expect(ids).not.toContain(otherUserNotificationId); // owner-scoped
    expect(all.body.meta.pagination).toBeDefined();

    const unread = await request(app.getHttpServer())
      .get('/api/v1/me/notifications?unread=true')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(unread.body.data.map((n: { id: string }) => n.id)).toEqual([unreadId]);
  });

  it('marks a notification read (owner) → drops out of the unread list', async () => {
    const patched = await request(app.getHttpServer())
      .patch(`/api/v1/me/notifications/${unreadId}`)
      .set(...bearer(learnerToken))
      .send({ read: true })
      .expect(200);
    expect(patched.body.data.read).toBe(true);

    const unread = await request(app.getHttpServer())
      .get('/api/v1/me/notifications?unread=true')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(unread.body.data).toHaveLength(0);
  });

  it('404s when patching another user’s notification or an unknown id', async () => {
    // The learner cannot touch another user's notification (hidden as 404).
    await request(app.getHttpServer())
      .patch(`/api/v1/me/notifications/${otherUserNotificationId}`)
      .set(...bearer(learnerToken))
      .send({ read: true })
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/v1/me/notifications/${randomUUID()}`)
      .set(...bearer(learnerToken))
      .send({ read: true })
      .expect(404);

    // The other user's notification is intact.
    const others = await request(app.getHttpServer())
      .get('/api/v1/me/notifications?unread=true')
      .set(...bearer(otherToken))
      .expect(200);
    expect(others.body.data.map((n: { id: string }) => n.id)).toEqual([otherUserNotificationId]);
  });
});
