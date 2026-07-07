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
import { STORAGE_PROVIDER } from '../src/providers/provider.tokens';
import type {
  PutObjectInput,
  StorageProvider,
  StoredObject,
} from '../src/providers/storage/storage-provider.interface';

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

const fakeStorage: StorageProvider = {
  name: 'fake',
  put: (input: PutObjectInput): Promise<StoredObject> =>
    Promise.resolve({
      key: input.key,
      url: `mem://${input.key}`,
      size: 0,
      contentType: input.contentType,
    }),
  get: () => Promise.resolve(Buffer.from('')),
  getUrl: (key: string) => Promise.resolve(`mem://${key}`),
  delete: () => Promise.resolve(),
};

describe('Tutor onboarding (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let applicantToken: string; // a learner token (no tutor role yet)
  let tutorToken: string; // the same user after the role is granted (token refreshed)
  let userId: string;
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
    userId = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000042') returning id`,
      )
    ).rows[0]!.id;

    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(fakePool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(fakeStorage)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const tokens = moduleRef.get(TokenService, { strict: false });
    applicantToken = await tokens.signAccess(userId, ['learner']);
    tutorToken = await tokens.signAccess(userId, ['tutor']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('submits an application with an intro-video upload (multipart) → pending profile', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tutor/applications')
      .set(...bearer(applicantToken))
      .field('headline', 'IELTS coach')
      .field('bio', 'Band 8 speaking')
      .attach('introVideo', Buffer.from('fake-mp4'), {
        filename: 'intro.mp4',
        contentType: 'video/mp4',
      })
      .expect(201);

    expect(res.body.data.status).toBe('pending');
    expect(res.body.data.headline).toBe('IELTS coach');
    expect(res.body.data.introVideoUrl).toContain(`mem://tutors/${userId}/intro-`);
  });

  it('forbids tutor self-management without the tutor role (403)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/tutor/me')
      .set(...bearer(applicantToken))
      .expect(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('selects taught tracks via PATCH /tutor/me (tutor role)', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/v1/tutor/me')
      .set(...bearer(tutorToken))
      .send({ trackIds: [ielts] })
      .expect(200);
    expect(res.body.data.trackIds).toEqual([ielts]);
  });

  it('sets availability via PUT /tutor/me/availability (tutor role)', async () => {
    const res = await request(app.getHttpServer())
      .put('/api/v1/tutor/me/availability')
      .set(...bearer(tutorToken))
      .send({
        onlineNow: true,
        slots: [{ startsAt: '2026-07-01T09:00:00.000Z', endsAt: '2026-07-01T10:00:00.000Z' }],
      })
      .expect(200);
    expect(res.body.data.onlineNow).toBe(true);
    expect(res.body.data.slots).toHaveLength(1);
  });

  it('rejects an invalid availability slot (400)', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/tutor/me/availability')
      .set(...bearer(tutorToken))
      .send({
        slots: [{ startsAt: '2026-07-01T10:00:00.000Z', endsAt: '2026-07-01T09:00:00.000Z' }],
      })
      .expect(400);
  });
});
