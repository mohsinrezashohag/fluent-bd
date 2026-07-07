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

describe('B2B organizations (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  // Every actor carries ONLY the 'learner' role — org-admin rights are per-resource, never a global role.
  let creatorId: string;
  let creatorToken: string;
  let memberId: string;
  let memberToken: string;
  let outsiderToken: string;
  let orgId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;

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
    creatorId = randomUUID();
    memberId = randomUUID();
    creatorToken = await tokens.signAccess(creatorId, ['learner']);
    memberToken = await tokens.signAccess(memberId, ['learner']);
    outsiderToken = await tokens.signAccess(randomUUID(), ['learner']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth to create an org', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/orgs')
      .send({ name: 'No Auth Co' })
      .expect(401);
  });

  it('creates an org and makes the creator its admin', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/orgs')
      .set(...bearer(creatorToken))
      .send({ name: 'Dhaka Academy' })
      .expect(201);
    expect(res.body.data.org.name).toBe('Dhaka Academy');
    expect(res.body.data.membership.userId).toBe(creatorId);
    expect(res.body.data.membership.role).toBe('admin');
    orgId = res.body.data.org.id;
  });

  it('hides the org from non-members (403) and shows it to the admin (200)', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}`)
      .set(...bearer(outsiderToken))
      .expect(403);

    const res = await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}`)
      .set(...bearer(creatorToken))
      .expect(200);
    expect(res.body.data.id).toBe(orgId);
  });

  it('lets an org admin add a member', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(creatorToken))
      .send({ userId: memberId })
      .expect(201);
    expect(res.body.data.userId).toBe(memberId);
    expect(res.body.data.role).toBe('learner');
  });

  it('forbids a non-admin member from adding members (403)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(memberToken))
      .send({ userId: randomUUID() })
      .expect(403);
  });

  it('rejects a duplicate add (409)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(creatorToken))
      .send({ userId: memberId })
      .expect(409);
  });

  it('lists members for a member (paginated) but not for outsiders (403)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(memberToken))
      .expect(200);
    expect(res.body.data.map((m: { userId: string }) => m.userId).sort()).toEqual(
      [creatorId, memberId].sort(),
    );
    expect(res.body.meta.pagination).toBeDefined();

    await request(app.getHttpServer())
      .get(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(outsiderToken))
      .expect(403);
  });

  it('lets an admin remove a member, then guards the last admin (409)', async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/orgs/${orgId}/members/${memberId}`)
      .set(...bearer(creatorToken))
      .expect(200);
    expect(res.body.data.userId).toBe(memberId);

    // The creator is now the only admin — they cannot remove themselves.
    await request(app.getHttpServer())
      .delete(`/api/v1/orgs/${orgId}/members/${creatorId}`)
      .set(...bearer(creatorToken))
      .expect(409);
  });

  it('validates the create body (400) and rejects a non-UUID member', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/orgs')
      .set(...bearer(creatorToken))
      .send({ name: 'x' }) // too short
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/orgs/${orgId}/members`)
      .set(...bearer(creatorToken))
      .send({ userId: 'not-a-uuid' })
      .expect(400);
  });
});
