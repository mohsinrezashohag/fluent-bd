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
import { LedgerPostingService } from '../src/payments/ledger-posting.service';

const MIGRATIONS_DIR = join(__dirname, '../../../db/migrations');

const fakePool = {
  query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }),
  end: () => Promise.resolve(),
} as unknown as Pool;

describe('Admin payouts (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let staffToken: string;
  let learnerToken: string;
  let tutorUserId: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await pg.exec(
      `insert into ledger_accounts (code, kind) values ('tutor_payable','liability'),('gateway_clearing','asset')`,
    );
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
    staffToken = await tokens.signAccess(randomUUID(), ['staff']);
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);

    // Set up one payable tutor: real user + approved KYC + an accrued earning (with its tutor_payable credit).
    const user = await pg.query<{ id: string }>(
      `insert into users (phone) values ('+8801710000099') returning id`,
    );
    tutorUserId = user.rows[0]!.id;
    await pg.query(
      `insert into kyc_records (user_id, doc_type, doc_ref, status, reviewed_at) values ($1,'nid','ref','approved', now())`,
      [tutorUserId],
    );
    const posting = moduleRef.get(LedgerPostingService, { strict: false });
    await posting.post({
      idempotencyKey: `setup:${randomUUID()}`,
      currency: 'BDT',
      entries: [
        {
          accountCode: 'gateway_clearing',
          direction: 'debit',
          amountMinor: 8000,
          entryType: 'lesson_spend',
        },
        {
          accountCode: 'tutor_payable',
          direction: 'credit',
          amountMinor: 8000,
          entryType: 'lesson_spend',
        },
      ],
    });
    await pg.query(
      `insert into tutor_earnings (tutor_user_id, session_id, minutes, rate_minor, gross_minor, fee_minor, net_minor, currency, status)
       values ($1, $2, 30, 0, 8000, 0, 8000, 'BDT', 'accrued')`,
      [tutorUserId, randomUUID()],
    );
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth and the staff role', async () => {
    await request(app.getHttpServer()).post('/api/v1/admin/payout-runs').send({}).expect(401);
    const forbidden = await request(app.getHttpServer())
      .post('/api/v1/admin/payout-runs')
      .set(...bearer(learnerToken))
      .send({})
      .expect(403);
    expect(forbidden.body.error.code).toBe('forbidden');
  });

  it('runs a payout, fetches the run, and retries a payout (staff)', async () => {
    const run = await request(app.getHttpServer())
      .post('/api/v1/admin/payout-runs')
      .set(...bearer(staffToken))
      .send({ tutorUserId })
      .expect(200);
    expect(run.body.data.payouts).toHaveLength(1);
    expect(run.body.data.payouts[0].status).toBe('sent');
    const runId: string = run.body.data.id;
    const payoutId: string = run.body.data.payouts[0].id;

    const fetched = await request(app.getHttpServer())
      .get(`/api/v1/admin/payout-runs/${runId}`)
      .set(...bearer(staffToken))
      .expect(200);
    expect(fetched.body.data.id).toBe(runId);
    expect(fetched.body.data.payouts).toHaveLength(1);

    const retried = await request(app.getHttpServer())
      .post(`/api/v1/admin/payouts/${payoutId}/retry`)
      .set(...bearer(staffToken))
      .expect(200);
    expect(retried.body.data.status).toBe('sent');
  });

  it('returns 404 for an unknown run', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/admin/payout-runs/${randomUUID()}`)
      .set(...bearer(staffToken))
      .expect(404);
  });

  it('hides the payout-run list from non-staff (403)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/payout-runs')
      .set(...bearer(learnerToken))
      .expect(403);
  });

  it('lists payout runs for staff with status counts + cursor meta', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/payout-runs')
      .set(...bearer(staffToken))
      .expect(200);

    expect(res.body.meta.pagination.limit).toBe(20);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    const run = res.body.data[0];
    expect(run).toHaveProperty('payoutCount');
    // The run created above paid one tutor (status `sent`).
    expect(run.sentCount + run.failedCount + run.pendingCount).toBe(run.payoutCount);
    expect(run.payoutCount).toBeGreaterThanOrEqual(1);
  });
});
