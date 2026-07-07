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

describe('Learner catalogue + billing reads (e2e)', () => {
  let app: INestApplication;
  let pg: PGlite;
  let learnerToken: string;
  let learnerId: string;
  let receiptId: string;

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
    learnerId = randomUUID();
    learnerToken = await tokens.signAccess(learnerId, ['learner']);

    // Catalogue seed.
    const lang = await pg.query<{ id: string }>(
      `insert into languages (code, name) values ('en','English') returning id`,
    );
    const market = await pg.query<{ id: string }>(
      `insert into markets (code, name, currency, default_language_id) values ('BD','Bangladesh','BDT',$1) returning id`,
      [lang.rows[0]!.id],
    );
    await pg.query(`insert into tracks (code, name, language_id) values ('ielts','IELTS',$1)`, [
      lang.rows[0]!.id,
    ]);
    await pg.query(`insert into accents (code, label) values ('bd','Bangladeshi')`);
    await pg.query(
      `insert into products (type, market_id, language_id, price_minor, currency, is_active)
       values ('payg',$1,$2,10000,'BDT',true)`,
      [market.rows[0]!.id, lang.rows[0]!.id],
    );

    // Billing seed for the learner: an active pack + a paid receipt with one line item.
    await pg.query(
      `insert into entitlements (owner_user_id, kind, remaining_units, status) values ($1,'lesson_pack',10,'active')`,
      [learnerId],
    );
    const inv = await pg.query<{ id: string }>(
      `insert into invoices (payer_type, payer_id, number, currency, subtotal_minor, tax_minor, total_minor, status, paid_at)
       values ('user',$1,$2,'BDT',10000,0,10000,'paid',now()) returning id`,
      [learnerId, `R-${Date.now()}`],
    );
    receiptId = inv.rows[0]!.id;
    await pg.query(
      `insert into invoice_line_items (invoice_id, description, quantity, unit_price_minor, amount_minor)
       values ($1,'Wallet top-up',1,10000,10000)`,
      [receiptId],
    );
  });

  afterAll(async () => {
    await app.close();
    await pg.close();
  });

  it('requires auth for the catalogue reads (401)', async () => {
    await request(app.getHttpServer()).get('/api/v1/tracks').expect(401);
  });

  it('lists tracks, accents, and active products for an authenticated learner', async () => {
    const tracks = await request(app.getHttpServer())
      .get('/api/v1/tracks')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(tracks.body.data.some((t: { code: string }) => t.code === 'ielts')).toBe(true);

    const accents = await request(app.getHttpServer())
      .get('/api/v1/accents')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(accents.body.data.some((a: { code: string }) => a.code === 'bd')).toBe(true);

    const products = await request(app.getHttpServer())
      .get('/api/v1/products?type=payg')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(products.body.data.length).toBeGreaterThanOrEqual(1);
    expect(products.body.data.every((p: { type: string }) => p.type === 'payg')).toBe(true);
  });

  it("lists the learner's entitlements", async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/me/entitlements?status=active')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].kind).toBe('lesson_pack');
    expect(res.body.data[0].remainingUnits).toBe(10);
  });

  it("lists the learner's receipts (cursor meta) and a single receipt with line items", async () => {
    const list = await request(app.getHttpServer())
      .get('/api/v1/me/receipts')
      .set(...bearer(learnerToken))
      .expect(200);
    expect(list.body.meta.pagination.limit).toBe(20);
    expect(list.body.data.some((r: { id: string }) => r.id === receiptId)).toBe(true);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receiptId}`)
      .set(...bearer(learnerToken))
      .expect(200);
    expect(detail.body.data.totalMinor).toBe(10000);
    expect(detail.body.data.lineItems).toHaveLength(1);
  });

  it("hides another user's receipt behind a 404", async () => {
    const otherToken = await app
      .get(TokenService, { strict: false })
      .signAccess(randomUUID(), ['learner']);
    await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receiptId}`)
      .set(...bearer(otherToken))
      .expect(404);
  });
});
