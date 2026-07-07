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

describe('Admin audit logs (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let db: DrizzleDB;
  let learnerToken: string;
  let staffToken: string;
  const actorId = randomUUID();
  const targetId = randomUUID();

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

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
    staffToken = await tokens.signAccess(randomUUID(), ['staff']);
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);

    await db.insert(schema.auditLogs).values([
      {
        actorUserId: actorId,
        action: 'user.suspended',
        targetType: 'user',
        targetId,
        before: { status: 'active' },
        after: { status: 'suspended', reason: 'spam' },
      },
      {
        actorUserId: randomUUID(),
        action: 'report_resolved',
        targetType: 'report',
        targetId: randomUUID(),
      },
    ]);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('hides the audit log from non-staff (403)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs')
      .set(...bearer(learnerToken))
      .expect(403);
  });

  it('lets staff list audit entries, cursor-paginated', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs')
      .set(...bearer(staffToken))
      .expect(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(2);
    expect(res.body.meta.pagination.limit).toBe(20);
  });

  it('filters by actor and by target, returning the captured snapshots', async () => {
    const byActor = await request(app.getHttpServer())
      .get(`/api/v1/admin/audit-logs?actor=${actorId}`)
      .set(...bearer(staffToken))
      .expect(200);
    expect(byActor.body.data).toHaveLength(1);
    expect(byActor.body.data[0].action).toBe('user.suspended');
    expect(byActor.body.data[0].after).toEqual({ status: 'suspended', reason: 'spam' });

    const byTarget = await request(app.getHttpServer())
      .get(`/api/v1/admin/audit-logs?targetType=user&targetId=${targetId}`)
      .set(...bearer(staffToken))
      .expect(200);
    expect(byTarget.body.data).toHaveLength(1);
    expect(byTarget.body.data[0].targetId).toBe(targetId);
  });
});
