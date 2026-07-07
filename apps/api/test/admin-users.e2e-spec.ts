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

describe('Admin users (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let db: DrizzleDB;
  let learnerToken: string;
  let staffId: string;
  let staffToken: string;
  let targetId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  async function auditCount(userId: string, action: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from audit_logs where target_type='user' and target_id=$1 and action=$2`,
      [userId, action],
    );
    return Number(r.rows[0]!.n);
  }

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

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
    staffId = randomUUID();
    staffToken = await tokens.signAccess(staffId, ['staff']);
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);

    const [u] = await db
      .insert(schema.users)
      .values({ phone: '+8801712345678', displayName: 'Target User', status: 'active' })
      .returning();
    targetId = u!.id;
    await db.insert(schema.userRoles).values({ userId: targetId, role: 'learner' });
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('hides every admin/users route from non-staff (403)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set(...bearer(learnerToken))
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${targetId}`)
      .set(...bearer(learnerToken))
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${targetId}/suspend`)
      .set(...bearer(learnerToken))
      .send({ reason: 'nope' })
      .expect(403);
  });

  it('lets staff list users (cursor meta) and search by phone substring', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set(...bearer(staffToken))
      .expect(200);
    expect(list.body.data.map((u: { id: string }) => u.id)).toContain(targetId);
    expect(list.body.meta.pagination.limit).toBe(20);

    const search = await request(app.getHttpServer())
      .get('/api/v1/admin/users?query=2345678')
      .set(...bearer(staffToken))
      .expect(200);
    expect(search.body.data.map((u: { id: string }) => u.id)).toContain(targetId);
  });

  it('lets staff fetch one user (with roles); unknown id is 404', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${targetId}`)
      .set(...bearer(staffToken))
      .expect(200);
    expect(res.body.data.id).toBe(targetId);
    expect(res.body.data.roles).toContain('learner');

    await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${randomUUID()}`)
      .set(...bearer(staffToken))
      .expect(404);
  });

  it('refuses self-suspension (403) and validates the body (400)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${staffId}/suspend`)
      .set(...bearer(staffToken))
      .send({ reason: 'cannot suspend self' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${targetId}/suspend`)
      .set(...bearer(staffToken))
      .send({ reason: 'no' }) // too short (min 3)
      .expect(400);
  });

  it('suspends then reinstates a user, writing audit rows; double actions are 409', async () => {
    const suspend = await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${targetId}/suspend`)
      .set(...bearer(staffToken))
      .send({ reason: 'policy violation' })
      .expect(200);
    expect(suspend.body.data.status).toBe('suspended');
    expect(await auditCount(targetId, 'user.suspended')).toBe(1);

    // Cannot suspend an already-suspended user.
    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${targetId}/suspend`)
      .set(...bearer(staffToken))
      .send({ reason: 'again' })
      .expect(409);

    const reinstate = await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${targetId}/reinstate`)
      .set(...bearer(staffToken))
      .send({ note: 'cleared' })
      .expect(200);
    expect(reinstate.body.data.status).toBe('active');
    expect(await auditCount(targetId, 'user.reinstated')).toBe(1);

    // Cannot reinstate an active user.
    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${targetId}/reinstate`)
      .set(...bearer(staffToken))
      .send({})
      .expect(409);
  });

  it('suspending a non-existent user is 404', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${randomUUID()}/suspend`)
      .set(...bearer(staffToken))
      .send({ reason: 'ghost user' })
      .expect(404);
  });
});
