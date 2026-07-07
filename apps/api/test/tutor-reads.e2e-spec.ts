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

describe('Tutor earnings + payouts reads (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerToken: string;
  let tutorAToken: string;
  let tutorAId: string;
  let tutorBId: string;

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
    tutorAId = randomUUID();
    tutorBId = randomUUID();
    tutorAToken = await tokens.signAccess(tutorAId, ['learner', 'tutor']);
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);

    // Seed earnings for both tutors + a payout for tutor A.
    for (const [tutor, status, net] of [
      [tutorAId, 'accrued', 24000],
      [tutorAId, 'paid', 24000],
      [tutorBId, 'accrued', 99000],
    ] as const) {
      await pg.query(
        `insert into tutor_earnings (tutor_user_id, session_id, minutes, rate_minor, gross_minor, fee_minor, net_minor, currency, status)
         values ($1,$2,30,1000,30000,6000,$3,'BDT',$4)`,
        [tutor, randomUUID(), net, status],
      );
    }
    const run = await pg.query<{ id: string }>(
      `insert into payout_runs (scheduled_for, status) values (now(),'done') returning id`,
    );
    await pg.query(
      `insert into payouts (run_id, tutor_user_id, amount_minor, currency, method, disbursement_provider, status)
       values ($1,$2,24000,'BDT','bkash','mock','sent')`,
      [run.rows[0]!.id, tutorAId],
    );
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('blocks a non-tutor from the tutor earnings/payouts reads (403)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/tutor/me/earnings')
      .set(...bearer(learnerToken))
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/tutor/me/payouts')
      .set(...bearer(learnerToken))
      .expect(403);
  });

  it('returns ONLY the tutor own earnings + summary (owner-scoped)', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/v1/tutor/me/earnings')
      .set(...bearer(tutorAToken))
      .expect(200);
    expect(list.body.meta.pagination.limit).toBe(20);
    expect(list.body.data).toHaveLength(2); // tutor A's two earnings, not tutor B's
    expect(list.body.data.every((e: { netMinor: number }) => e.netMinor === 24000)).toBe(true);

    const summary = await request(app.getHttpServer())
      .get('/api/v1/tutor/me/earnings/summary')
      .set(...bearer(tutorAToken))
      .expect(200);
    expect(summary.body.data.accruedNetMinor).toBe(24000);
    expect(summary.body.data.paidNetMinor).toBe(24000);
    expect(summary.body.data.heldNetMinor).toBe(0);
  });

  it('filters earnings by status and lists the tutor own payouts', async () => {
    const accrued = await request(app.getHttpServer())
      .get('/api/v1/tutor/me/earnings?status=accrued')
      .set(...bearer(tutorAToken))
      .expect(200);
    expect(accrued.body.data).toHaveLength(1);
    expect(accrued.body.data[0].status).toBe('accrued');

    const payouts = await request(app.getHttpServer())
      .get('/api/v1/tutor/me/payouts')
      .set(...bearer(tutorAToken))
      .expect(200);
    expect(payouts.body.data).toHaveLength(1);
    expect(payouts.body.data[0].amountMinor).toBe(24000);
    expect(payouts.body.data[0].status).toBe('sent');
  });
});
