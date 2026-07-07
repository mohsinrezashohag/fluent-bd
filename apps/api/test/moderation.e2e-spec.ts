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

describe('Moderation reports (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerId: string;
  let learnerToken: string;
  let staffId: string;
  let staffToken: string;
  let reportId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  async function resolvedAuditCount(targetId: string): Promise<number> {
    const r = await pg.query<{ n: string }>(
      `select count(*) as n from audit_logs where target_type='report' and target_id=$1 and action='report_resolved'`,
      [targetId],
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
    learnerId = randomUUID();
    staffId = randomUUID();
    learnerToken = await tokens.signAccess(learnerId, ['learner']);
    staffToken = await tokens.signAccess(staffId, ['staff']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth to file a report', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/reports')
      .send({ targetType: 'session', targetId: randomUUID(), reason: 'spam' })
      .expect(401);
  });

  it('lets any authenticated user file a report (polymorphic target)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set(...bearer(learnerToken))
      .send({ targetType: 'session', targetId: randomUUID(), reason: 'abusive language' })
      .expect(201);
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.reporterUserId).toBe(learnerId);
    reportId = res.body.data.id;
  });

  it('rejects self-reporting and an unknown target type (400)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set(...bearer(learnerToken))
      .send({ targetType: 'user', targetId: learnerId, reason: 'me' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set(...bearer(learnerToken))
      .send({ targetType: 'planet', targetId: randomUUID(), reason: 'nope' })
      .expect(400);
  });

  it('hides the moderation queue from non-staff (403)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/moderation/reports?status=open')
      .set(...bearer(learnerToken))
      .expect(403);
  });

  it('lets staff list the queue, cursor-paginated', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/moderation/reports?status=open')
      .set(...bearer(staffToken))
      .expect(200);
    expect(res.body.data.map((r: { id: string }) => r.id)).toContain(reportId);
    expect(res.body.meta.pagination).toBeDefined();
    expect(res.body.meta.pagination.limit).toBe(20);
  });

  it('blocks a non-staff user from resolving (403)', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/moderation/reports/${reportId}/resolve`)
      .set(...bearer(learnerToken))
      .send({ action: 'actioned', note: 'should not pass' })
      .expect(403);
  });

  it('lets staff resolve a report, writing an audit log; a second resolve is 409', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/moderation/reports/${reportId}/resolve`)
      .set(...bearer(staffToken))
      .send({ action: 'actioned', note: 'warned the user' })
      .expect(200);
    expect(res.body.data.status).toBe('actioned');
    expect(res.body.data.handledBy).toBe(staffId);

    expect(await resolvedAuditCount(reportId)).toBe(1);

    // Idempotency of the human action: it cannot be resolved twice.
    await request(app.getHttpServer())
      .post(`/api/v1/admin/moderation/reports/${reportId}/resolve`)
      .set(...bearer(staffToken))
      .send({ action: 'dismissed', note: 'second look' })
      .expect(409);
    expect(await resolvedAuditCount(reportId)).toBe(1); // no extra audit row
  });

  it('validates the resolution body and a missing report', async () => {
    const open = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set(...bearer(learnerToken))
      .send({ targetType: 'review', targetId: randomUUID(), reason: 'off-topic' })
      .expect(201);

    // Invalid action.
    await request(app.getHttpServer())
      .post(`/api/v1/admin/moderation/reports/${open.body.data.id}/resolve`)
      .set(...bearer(staffToken))
      .send({ action: 'banhammer', note: 'nope' })
      .expect(400);

    // Unknown report id (with an otherwise-valid body).
    await request(app.getHttpServer())
      .post(`/api/v1/admin/moderation/reports/${randomUUID()}/resolve`)
      .set(...bearer(staffToken))
      .send({ action: 'actioned', note: 'gone' })
      .expect(404);
  });
});
