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

describe('Matching discovery (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerToken: string;
  let tutorToken: string;
  let verifiedTutorId: string;
  let ielts: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    await seed(db);
    ielts = (await pg.query<{ id: string }>(`select id from tracks where code='ielts' limit 1`))
      .rows[0]!.id;

    // One verified, discoverable tutor teaching IELTS; one pending tutor that must never surface.
    verifiedTutorId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000060') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(
      `insert into tutor_profiles (user_id, status, rating_avg) values ($1,'verified','4.50')`,
      [verifiedTutorId],
    );
    await pg.query(`insert into tutor_tracks (tutor_id, track_id) values ($1,$2)`, [
      verifiedTutorId,
      ielts,
    ]);
    const pendingTutorId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000061') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'pending')`, [
      pendingTutorId,
    ]);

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
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);
    tutorToken = await tokens.signAccess(verifiedTutorId, ['tutor']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth for discovery', async () => {
    await request(app.getHttpServer()).get('/api/v1/tutors').expect(401);
  });

  it('lists only verified tutors, filterable by track, cursor-paginated', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/tutors?filter[track]=${ielts}`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(res.body.data.map((t: { userId: string }) => t.userId)).toEqual([verifiedTutorId]);
    expect(res.body.data[0].online).toBe(false);
    expect(res.body.meta.pagination).toBeDefined();

    await request(app.getHttpServer())
      .get(`/api/v1/tutors/${verifiedTutorId}`)
      .set(...bearer(learnerToken))
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/tutors/${randomUUID()}`)
      .set(...bearer(learnerToken))
      .expect(404);
  });

  it('presence: tutor goes online (RBAC), then online=true surfaces them', async () => {
    // Non-tutor cannot set presence.
    await request(app.getHttpServer())
      .put('/api/v1/tutor/me/presence')
      .set(...bearer(learnerToken))
      .send({ online: true })
      .expect(403);

    // Before going online, the online filter is empty.
    const before = await request(app.getHttpServer())
      .get('/api/v1/tutors?online=true')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(before.body.data).toHaveLength(0);

    await request(app.getHttpServer())
      .put('/api/v1/tutor/me/presence')
      .set(...bearer(tutorToken))
      .send({ online: true })
      .expect(200);

    const after = await request(app.getHttpServer())
      .get('/api/v1/tutors?online=true')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(after.body.data.map((t: { userId: string }) => t.userId)).toEqual([verifiedTutorId]);
    expect(after.body.data[0].online).toBe(true);
  });

  it('favourites: add → list → remove', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/favourites')
      .set(...bearer(learnerToken))
      .send({ tutorId: verifiedTutorId })
      .expect(204);

    const list = await request(app.getHttpServer())
      .get('/api/v1/favourites')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(list.body.data.map((t: { userId: string }) => t.userId)).toEqual([verifiedTutorId]);

    await request(app.getHttpServer())
      .delete(`/api/v1/favourites/${verifiedTutorId}`)
      .set(...bearer(learnerToken))
      .expect(204);
    const empty = await request(app.getHttpServer())
      .get('/api/v1/favourites')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(empty.body.data).toHaveLength(0);
  });

  it('bookings: create (validated) → list → cancel', async () => {
    const start = new Date(Date.now() + 3 * 86_400_000).toISOString();

    // Past start is rejected.
    await request(app.getHttpServer())
      .post('/api/v1/bookings')
      .set(...bearer(learnerToken))
      .send({
        tutorId: verifiedTutorId,
        scheduledStart: '2020-01-01T00:00:00.000Z',
        durationMin: 30,
      })
      .expect(400);

    const created = await request(app.getHttpServer())
      .post('/api/v1/bookings')
      .set(...bearer(learnerToken))
      .send({ tutorId: verifiedTutorId, scheduledStart: start, durationMin: 30 })
      .expect(201);
    expect(created.body.data.status).toBe('booked');
    const bookingId: string = created.body.data.id;

    const list = await request(app.getHttpServer())
      .get('/api/v1/bookings?status=booked')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(list.body.data.some((b: { id: string }) => b.id === bookingId)).toBe(true);

    const cancelled = await request(app.getHttpServer())
      .delete(`/api/v1/bookings/${bookingId}`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(cancelled.body.data.status).toBe('cancelled');
  });
});
