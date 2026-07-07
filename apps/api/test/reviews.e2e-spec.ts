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

describe('Reviews / ratings (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerId: string;
  let learnerToken: string;
  let strangerToken: string;
  let tutorId: string;
  let sessionId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

    // A verified (discoverable) tutor and a completed session the learner took with them.
    tutorId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000099') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [
      tutorId,
    ]);
    learnerId = randomUUID();
    sessionId = (
      await pg.query<{ id: string }>(
        `insert into sessions (type, learner_user_id, tutor_user_id, mode, status)
         values ('human_1on1',$1,$2,'video','completed') returning id`,
        [learnerId, tutorId],
      )
    ).rows[0]!.id;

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
    strangerToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/review`)
      .send({ score: 5 })
      .expect(401);
  });

  it('a participant reviews → the tutor rating updates (visible in discovery) and the review lists', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/review`)
      .set(...bearer(learnerToken))
      .send({ score: 5, text: 'excellent lesson' })
      .expect(200);
    expect(res.body.data.score).toBe(5);
    expect(res.body.data.rateeUserId).toBe(tutorId);

    // The recompute (through identity) is visible on the discovery card.
    const card = await request(app.getHttpServer())
      .get(`/api/v1/tutors/${tutorId}`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(card.body.data.ratingAvg).toBe('5.00');
    expect(card.body.data.ratingCount).toBe(1);

    // The review is listed, cursor-paginated.
    const list = await request(app.getHttpServer())
      .get(`/api/v1/tutors/${tutorId}/reviews`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(list.body.data.map((r: { score: number }) => r.score)).toEqual([5]);
    expect(list.body.meta.pagination).toBeDefined();
  });

  it('rejects a duplicate review (409) and a non-participant (403)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/review`)
      .set(...bearer(learnerToken))
      .send({ score: 4 })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/review`)
      .set(...bearer(strangerToken))
      .send({ score: 4 })
      .expect(403);
  });

  it('validates the score (1–5)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/sessions/${sessionId}/review`)
      .set(...bearer(learnerToken))
      .send({ score: 9 })
      .expect(400);
  });
});
