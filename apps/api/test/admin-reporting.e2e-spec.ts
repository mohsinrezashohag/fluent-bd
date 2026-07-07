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

const DAY = '2026-06-15';
const at = (day: string): Date => new Date(`${day}T10:00:00.000Z`);

describe('Admin finance & metrics (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerToken: string;
  let staffToken: string;

  const bearer = (t: string): [string, string] => ['Authorization', `Bearer ${t}`];

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const accountIds = new Map<string, string>();
    for (const [code, kind] of [
      ['user_wallet', 'liability'],
      ['gateway_clearing', 'asset'],
    ] as [string, string][]) {
      const r = await pg.query<{ id: string }>(
        `insert into ledger_accounts (code, kind) values ($1,$2) returning id`,
        [code, kind],
      );
      accountIds.set(code, r.rows[0]!.id);
    }

    // A matched top-up: paid settlement + its balanced ledger group (single statement → balanced).
    const t1 = (
      await pg.query<{ id: string }>(
        `insert into payment_transactions (payer_type, payer_id, provider, amount_minor, currency, status, webhook_verified_at)
         values ('user',$1,'sslcommerz',20000,'BDT','paid',$2) returning id`,
        [randomUUID(), at(DAY)],
      )
    ).rows[0]!.id;
    const groupId = randomUUID();
    await pg.query(
      `insert into ledger_entries
         (txn_group_id, account_id, direction, amount_minor, currency, entry_type, ref_type, ref_id, created_at)
       values
         ($1,$2,'credit',20000,'BDT','topup','payment_transaction',$4,$5),
         ($1,$3,'debit',20000,'BDT','topup','payment_transaction',$4,$5)`,
      [groupId, accountIds.get('user_wallet'), accountIds.get('gateway_clearing'), t1, at(DAY)],
    );

    // A verified tutor + a completed lesson for the KPI window.
    const tutor = (
      await pg.query<{ id: string }>(
        `insert into users (phone) values ('+8801710000055') returning id`,
      )
    ).rows[0]!.id;
    await pg.query(`insert into tutor_profiles (user_id, status) values ($1,'verified')`, [tutor]);
    await pg.query(
      `insert into sessions (type, learner_user_id, tutor_user_id, mode, status, started_at)
       values ('human_1on1',$1,$2,'video','completed',$3)`,
      [randomUUID(), tutor, at(DAY)],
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
    learnerToken = await tokens.signAccess(randomUUID(), ['learner']);
    staffToken = await tokens.signAccess(randomUUID(), ['staff']);
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  describe('GET /admin/finance/ledger-accounts', () => {
    const path = '/api/v1/admin/finance/ledger-accounts';

    it('requires auth (401) and staff role (403)', async () => {
      await request(app.getHttpServer()).get(path).expect(401);
      await request(app.getHttpServer())
        .get(path)
        .set(...bearer(learnerToken))
        .expect(403);
    });

    it('returns account balances + a balanced integrity check for staff', async () => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set(...bearer(staffToken))
        .expect(200);
      const wallet = res.body.data.accounts.find(
        (a: { code: string; currency: string }) => a.code === 'user_wallet' && a.currency === 'BDT',
      );
      expect(wallet.balanceMinor).toBe(20000);
      const bdt = res.body.data.integrity.find((r: { currency: string }) => r.currency === 'BDT');
      expect(bdt.balanced).toBe(true);
      expect(bdt.sumMinor).toBe(0);
    });
  });

  describe('GET /admin/finance/reconciliation', () => {
    const path = `/api/v1/admin/finance/reconciliation?date=${DAY}`;

    it('is staff-gated (403 for a learner)', async () => {
      await request(app.getHttpServer())
        .get(path)
        .set(...bearer(learnerToken))
        .expect(403);
    });

    it('reconciles the matched settlement for staff', async () => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set(...bearer(staffToken))
        .expect(200);
      const bdt = res.body.data.currencies.find((c: { currency: string }) => c.currency === 'BDT');
      expect(bdt.discrepancyMinor).toBe(0);
      expect(bdt.reconciled).toBe(true);
      expect(res.body.data.discrepancies).toHaveLength(0);
    });

    it('rejects a malformed date (400)', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/admin/finance/reconciliation?date=2026-13-40')
        .set(...bearer(staffToken))
        .expect(400);
    });
  });

  describe('GET /admin/metrics', () => {
    const path = '/api/v1/admin/metrics?from=2026-06-01&to=2026-06-30';

    it('is staff-gated (403 for a learner)', async () => {
      await request(app.getHttpServer())
        .get(path)
        .set(...bearer(learnerToken))
        .expect(403);
    });

    it('returns the KPI summary for staff', async () => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set(...bearer(staffToken))
        .expect(200);
      const m = res.body.data;
      expect(m.learners.active).toBe(1);
      expect(m.lessons.completed).toBe(1);
      expect(m.revenue.grossCollectedMinor).toBe(20000);
      expect(m.arpuMinor).toBe(20000);
      expect(m.tutors).toEqual({ verified: 1, active: 1, utilisation: 1 });
      expect(m.costPerLessonMinor).toBe(0);
      expect(m.costPerLessonPlaceholder).toBe(true);
    });
  });
});
